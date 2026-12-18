//! Orchestrator: turns LCU champ-select events into stats fetches and
//! auto-imports, and publishes an [`AppState`] for the UI.

use crate::champselect::derive_selection;
use crate::client::LcuClient;
use crate::connection::LcuEvent;
use crate::static_data::StaticData;
use crate::stats_client::{StatsError, StatsSource};
use hpl_shared::{
    AppState, ChampionStats, FlashKey, ImportResult, LastImport, LcuState, Role, Selection,
    Settings,
};
use std::collections::HashSet;
use std::future::Future;
use std::sync::{Arc, RwLock};
use std::time::Duration;
use tokio::sync::{mpsc, watch};
use tokio::time::Instant;

/// Delay between a selection change and the stats request.
const DEBOUNCE: Duration = Duration::from_millis(300);

/// Writes a build into the League client (the real LCU, or a fake in tests).
pub trait Importer: Send + Sync {
    fn import_all(
        &self,
        stats: &ChampionStats,
        champion_name: &str,
        flash: FlashKey,
    ) -> impl Future<Output = ImportResult> + Send;
}

/// The production importer: delegates to [`crate::importer::import_all`].
pub struct LcuImporter(pub LcuClient);

impl Importer for LcuImporter {
    async fn import_all(
        &self,
        stats: &ChampionStats,
        champion_name: &str,
        flash: FlashKey,
    ) -> ImportResult {
        crate::importer::import_all(&self.0, stats, champion_name, flash).await
    }
}

/// Commands from the UI.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Command {
    /// Overrides the assigned role until the champion changes.
    SetRole(Role),
    /// Imports the current stats now (ignores the auto-import key). No-op while
    /// no stats are loaded.
    ImportNow,
}

pub type ImporterFactory<I> = Arc<dyn Fn(LcuClient) -> I + Send + Sync>;

/// Spawns the orchestrator task. It stops when `events` closes or when every
/// state receiver is dropped. `data` may start empty ([`StaticData::default`])
/// and be filled later: labels are recomputed whenever it changes.
pub fn spawn_orchestrator<S: StatsSource + 'static, I: Importer + 'static>(
    events: mpsc::Receiver<LcuEvent>,
    commands: mpsc::Receiver<Command>,
    stats: Arc<S>,
    importer_for: ImporterFactory<I>,
    mut data: watch::Receiver<Arc<StaticData>>,
    settings: Arc<RwLock<Settings>>,
) -> watch::Receiver<AppState> {
    let current = data.borrow_and_update().clone();
    let (tx, rx) = watch::channel(initial_state());
    let (fetch_tx, fetch_rx) = mpsc::unbounded_channel();
    let (import_tx, import_rx) = mpsc::unbounded_channel();
    let orch = Orchestrator {
        app: initial_state(),
        client: None,
        manual_role: None,
        target: None,
        debounce: None,
        generation: 0,
        importing: false,
        import_now_queued: false,
        imported: HashSet::new(),
        stats,
        importer_for,
        data: current,
        settings,
        fetch_tx,
        import_tx,
    };
    tokio::spawn(orch.run(tx, events, commands, data, fetch_rx, import_rx));
    rx
}

fn initial_state() -> AppState {
    AppState {
        lcu: LcuState::Disconnected,
        selection: None,
        role: None,
        stats: None,
        stats_error: None,
        loading: false,
        last_import: None,
        labels: None,
        patch: None,
    }
}

/// What the stats shown / being fetched are for: champion and requested role.
type Target = (u32, Option<Role>);

/// A finished fetch, tagged with the generation it was started for.
type Fetched = (u64, Result<ChampionStats, StatsError>);

struct Orchestrator<S, I> {
    app: AppState,
    client: Option<LcuClient>,
    /// `SetRole` override, valid while the champion stays the same.
    manual_role: Option<(u32, Role)>,
    target: Option<Target>,
    /// When the debounced fetch for `target` fires.
    debounce: Option<Instant>,
    /// Bumped on every target change: results of older fetches are dropped.
    generation: u64,
    importing: bool,
    /// An `ImportNow` arrived while an import was running.
    import_now_queued: bool,
    /// Auto-import keys `"{game_id}:{champion_id}:{role}"` already imported.
    imported: HashSet<String>,
    stats: Arc<S>,
    importer_for: ImporterFactory<I>,
    /// Latest static data (see `on_data`).
    data: Arc<StaticData>,
    settings: Arc<RwLock<Settings>>,
    fetch_tx: mpsc::UnboundedSender<Fetched>,
    import_tx: mpsc::UnboundedSender<ImportResult>,
}

async fn sleep_until(deadline: Option<Instant>) {
    match deadline {
        Some(d) => tokio::time::sleep_until(d).await,
        None => std::future::pending().await,
    }
}

impl<S: StatsSource + 'static, I: Importer + 'static> Orchestrator<S, I> {
    async fn run(
        mut self,
        tx: watch::Sender<AppState>,
        mut events: mpsc::Receiver<LcuEvent>,
        mut commands: mpsc::Receiver<Command>,
        mut data: watch::Receiver<Arc<StaticData>>,
        mut fetch_rx: mpsc::UnboundedReceiver<Fetched>,
        mut import_rx: mpsc::UnboundedReceiver<ImportResult>,
    ) {
        let mut commands_open = true;
        let mut data_open = true;
        loop {
            tokio::select! {
                _ = tx.closed() => return,
                ev = events.recv() => match ev {
                    Some(ev) => self.on_event(ev),
                    None => return,
                },
                cmd = commands.recv(), if commands_open => match cmd {
                    Some(cmd) => self.on_command(cmd),
                    None => commands_open = false,
                },
                changed = data.changed(), if data_open => match changed {
                    Ok(()) => self.on_data(data.borrow_and_update().clone()),
                    Err(_) => data_open = false,
                },
                _ = sleep_until(self.debounce) => self.start_fetch(),
                Some(fetched) = fetch_rx.recv() => self.on_fetched(fetched),
                Some(result) = import_rx.recv() => self.on_imported(result),
            }
            tx.send_if_modified(|current| {
                if *current == self.app {
                    false
                } else {
                    *current = self.app.clone();
                    true
                }
            });
        }
    }

    fn settings(&self) -> Settings {
        self.settings
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    fn on_event(&mut self, ev: LcuEvent) {
        match ev {
            LcuEvent::Connected(client) => {
                self.client = Some(client);
                self.app.lcu = LcuState::Connected;
                self.maybe_auto_import();
            }
            LcuEvent::Disconnected => {
                self.client = None;
                self.app.lcu = LcuState::Disconnected;
                self.set_selection(None);
            }
            LcuEvent::Session(None) => {
                self.app.lcu = LcuState::Connected;
                self.set_selection(None);
            }
            LcuEvent::Session(Some(session)) => {
                self.app.lcu = LcuState::ChampSelect;
                self.set_selection(derive_selection(&session));
            }
        }
    }

    fn on_command(&mut self, cmd: Command) {
        match cmd {
            Command::SetRole(role) => {
                if let Some(sel) = &self.app.selection {
                    self.manual_role = Some((sel.champion_id, role));
                    self.refresh_target();
                }
            }
            Command::ImportNow => {
                if self.importing {
                    self.import_now_queued = true;
                } else {
                    self.import_now();
                }
            }
        }
    }

    fn set_selection(&mut self, selection: Option<Selection>) {
        let champion = selection.as_ref().map(|s| s.champion_id);
        if self.manual_role.is_some_and(|(c, _)| Some(c) != champion) {
            self.manual_role = None;
        }
        if selection.is_none() {
            self.app.last_import = None;
        }
        self.app.selection = selection;
        self.refresh_target();
        self.maybe_auto_import();
    }

    /// Recomputes what stats are wanted. On a change, the current stats are
    /// dropped at once (never shown or imported for another champion/role)
    /// and a debounced fetch is scheduled.
    fn refresh_target(&mut self) {
        let target = self.app.selection.as_ref().map(|s| {
            let role = match self.manual_role {
                Some((c, r)) if c == s.champion_id => Some(r),
                _ => s.role,
            };
            (s.champion_id, role)
        });
        self.app.role = target.and_then(|(_, r)| r);
        if target == self.target {
            return;
        }
        self.target = target;
        self.generation += 1;
        self.app.stats = None;
        self.app.stats_error = None;
        match target {
            None => {
                self.debounce = None;
                self.app.loading = false;
                self.app.labels = None;
                self.app.patch = None;
            }
            Some((champion, _)) => {
                self.debounce = Some(Instant::now() + DEBOUNCE);
                self.app.loading = true;
                self.app.labels = Some(self.data.labels_for(champion, None));
                let patch = self.data.patch();
                self.app.patch = (!patch.is_empty()).then_some(patch);
            }
        }
    }

    /// New static data (Data Dragon loaded late): re-derives the names shown
    /// for the current target, without refetching stats.
    fn on_data(&mut self, data: Arc<StaticData>) {
        self.data = data;
        let Some((champion, _)) = self.target else {
            return;
        };
        self.app.labels = Some(self.data.labels_for(champion, self.app.stats.as_ref()));
        if self.app.stats.is_none() {
            let patch = self.data.patch();
            self.app.patch = (!patch.is_empty()).then_some(patch);
        }
    }

    fn start_fetch(&mut self) {
        self.debounce = None;
        let Some((champion, role)) = self.target else {
            return;
        };
        let generation = self.generation;
        let source = self.stats.clone();
        let tx = self.fetch_tx.clone();
        tokio::spawn(async move {
            let result = source.stats(champion, role).await;
            let _ = tx.send((generation, result));
        });
    }

    fn on_fetched(&mut self, (generation, result): Fetched) {
        if generation != self.generation {
            return; // stale: the selection moved on since this fetch started
        }
        self.app.loading = false;
        match result {
            Ok(stats) => {
                self.app.labels = Some(self.data.labels_for(stats.champion_id, Some(&stats)));
                self.app.patch = Some(stats.patch.clone());
                self.app.stats = Some(stats);
                self.app.stats_error = None;
                self.maybe_auto_import();
            }
            Err(StatsError(kind)) => {
                self.app.stats = None;
                self.app.stats_error = Some(kind);
            }
        }
    }

    /// Current stats if they belong to the selected champion.
    fn importable(&self) -> Option<(&Selection, &ChampionStats)> {
        let sel = self.app.selection.as_ref()?;
        let stats = self.app.stats.as_ref()?;
        (stats.champion_id == sel.champion_id && self.client.is_some()).then_some((sel, stats))
    }

    fn maybe_auto_import(&mut self) {
        if self.importing || !self.settings().auto_import {
            return;
        }
        let Some((sel, stats)) = self.importable() else {
            return;
        };
        if !sel.locked {
            return;
        }
        let key = import_key(sel, stats);
        if self.imported.contains(&key) {
            return;
        }
        self.start_import();
    }

    fn import_now(&mut self) {
        if self.importable().is_some() {
            self.start_import();
        }
    }

    fn start_import(&mut self) {
        let Some((sel, stats)) = self.importable() else {
            return;
        };
        let key = import_key(sel, stats);
        let stats = stats.clone();
        let Some(client) = self.client.clone() else {
            return;
        };
        self.imported.insert(key);
        let name = self.data.champion_name(stats.champion_id);
        let flash = self.settings().flash_key;
        let importer = (self.importer_for)(client);
        let tx = self.import_tx.clone();
        self.importing = true;
        tokio::spawn(async move {
            let result = importer.import_all(&stats, &name, flash).await;
            let _ = tx.send(result);
        });
    }

    fn on_imported(&mut self, result: ImportResult) {
        self.importing = false;
        self.app.last_import = Some(LastImport {
            at_ms: now_ms(),
            result,
        });
        if std::mem::take(&mut self.import_now_queued) {
            self.import_now();
        } else {
            self.maybe_auto_import();
        }
    }
}

fn import_key(sel: &Selection, stats: &ChampionStats) -> String {
    format!("{}:{}:{:?}", sel.game_id, stats.champion_id, stats.role)
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::credentials::LcuCredentials;
    use hpl_shared::{PartResult, Rated, RunePage, Skill, StatsErrorKind};
    use serde_json::{json, Value};
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Mutex;

    fn rated<T>(value: T) -> Rated<T> {
        Rated {
            value,
            games: 10,
            win_rate: 0.5,
        }
    }

    fn stats_for(champion_id: u32, role: Role) -> ChampionStats {
        ChampionStats {
            champion_id,
            role,
            patch: "26.10".into(),
            from_previous_patch: false,
            low_data: false,
            games: 500,
            win_rate: 0.52,
            pick_rate: 0.1,
            ban_rate: 0.05,
            runes: rated(RunePage {
                primary_style_id: 8100,
                sub_style_id: 8200,
                perk_ids: vec![8112, 8139, 8138, 8135, 8226, 8210],
                shard_ids: vec![5008, 5008, 5001],
            }),
            spells: rated([4, 14]),
            start_items: rated(vec![1056]),
            core_items: rated(vec![6655]),
            core_timings_min: vec![11],
            boots: None,
            skill_path: rated(vec![Skill::Q]),
            skill_max_order: [Skill::Q, Skill::W, Skill::E],
        }
    }

    #[derive(Default)]
    struct FakeStats {
        calls: Mutex<Vec<Target>>,
        delays: Mutex<HashMap<u32, Duration>>,
        errors: Mutex<HashMap<u32, StatsErrorKind>>,
    }

    impl FakeStats {
        fn calls(&self) -> Vec<Target> {
            self.calls.lock().unwrap().clone()
        }
    }

    impl StatsSource for FakeStats {
        async fn stats(
            &self,
            champion_id: u32,
            role: Option<Role>,
        ) -> Result<ChampionStats, StatsError> {
            self.calls.lock().unwrap().push((champion_id, role));
            let delay = self.delays.lock().unwrap().get(&champion_id).copied();
            let error = self.errors.lock().unwrap().get(&champion_id).copied();
            tokio::time::sleep(delay.unwrap_or(Duration::from_millis(50))).await;
            match error {
                Some(kind) => Err(StatsError(kind)),
                None => Ok(stats_for(champion_id, role.unwrap_or(Role::Mid))),
            }
        }
    }

    #[derive(Default)]
    struct Recorder {
        imports: Mutex<Vec<(u32, Role, String)>>,
        in_flight: AtomicUsize,
        max_in_flight: AtomicUsize,
        delay_ms: AtomicUsize,
    }

    impl Recorder {
        fn imports(&self) -> Vec<(u32, Role, String)> {
            self.imports.lock().unwrap().clone()
        }
    }

    struct FakeImporter(Arc<Recorder>);

    impl Importer for FakeImporter {
        async fn import_all(
            &self,
            stats: &ChampionStats,
            champion_name: &str,
            _flash: FlashKey,
        ) -> ImportResult {
            let r = &self.0;
            let now = r.in_flight.fetch_add(1, Ordering::SeqCst) + 1;
            r.max_in_flight.fetch_max(now, Ordering::SeqCst);
            r.imports.lock().unwrap().push((
                stats.champion_id,
                stats.role,
                champion_name.to_string(),
            ));
            let delay = r.delay_ms.load(Ordering::SeqCst) as u64;
            tokio::time::sleep(Duration::from_millis(delay.max(10))).await;
            r.in_flight.fetch_sub(1, Ordering::SeqCst);
            ImportResult {
                runes: PartResult::Ok,
                spells: PartResult::Ok,
                items: PartResult::Error,
            }
        }
    }

    fn static_data() -> StaticData {
        StaticData::from_json(
            "26.10.1".into(),
            &json!({"data": {
                "Ahri": {"id": "Ahri", "key": "103", "name": "Ahri"},
                "Orianna": {"id": "Orianna", "key": "61", "name": "Orianna"}
            }}),
            &json!([]),
            &json!({"data": {"1056": {"name": "Anneau de Doran"}}}),
            &json!({"data": {"SummonerFlash": {"key": "4", "name": "Saut éclair"}}}),
        )
    }

    struct H {
        ev: mpsc::Sender<LcuEvent>,
        cmd: mpsc::Sender<Command>,
        state: watch::Receiver<AppState>,
        stats: Arc<FakeStats>,
        rec: Arc<Recorder>,
        data: watch::Sender<Arc<StaticData>>,
    }

    impl H {
        fn new(auto_import: bool) -> H {
            H::with_data(auto_import, static_data())
        }

        fn with_data(auto_import: bool, data: StaticData) -> H {
            let (ev, events) = mpsc::channel(32);
            let (cmd, commands) = mpsc::channel(32);
            let stats = Arc::new(FakeStats::default());
            let rec = Arc::new(Recorder::default());
            let r = rec.clone();
            let factory: ImporterFactory<FakeImporter> =
                Arc::new(move |_c| FakeImporter(r.clone()));
            let settings = Arc::new(RwLock::new(Settings {
                auto_import,
                ..Settings::default()
            }));
            let (data, data_rx) = watch::channel(Arc::new(data));
            let state =
                spawn_orchestrator(events, commands, stats.clone(), factory, data_rx, settings);
            H {
                ev,
                cmd,
                state,
                stats,
                rec,
                data,
            }
        }

        fn now(&self) -> AppState {
            self.state.borrow().clone()
        }

        async fn send(&self, e: LcuEvent) {
            let _ = self.ev.send(e).await;
        }

        async fn connect(&self) {
            let c = LcuClient::new(&LcuCredentials {
                port: 1,
                password: "x".into(),
            });
            self.send(LcuEvent::Connected(c)).await;
        }

        async fn session(&self, champion: u32, locked: bool) {
            self.send(LcuEvent::Session(Some(session(champion, locked))))
                .await;
        }

        async fn command(&self, c: Command) {
            let _ = self.cmd.send(c).await;
        }
    }

    fn session(champion: u32, locked: bool) -> Value {
        json!({
            "gameId": 77,
            "localPlayerCellId": 0,
            "myTeam": [{
                "cellId": 0,
                "championId": if locked { champion } else { 0 },
                "championPickIntent": champion,
                "assignedPosition": "middle"
            }],
            "actions": [[{"type": "pick", "actorCellId": 0, "completed": locked}]]
        })
    }

    async fn sleep_ms(ms: u64) {
        tokio::time::sleep(Duration::from_millis(ms)).await;
    }

    /// Long enough for debounce + fetch + import with default fakes.
    async fn settle() {
        sleep_ms(2_000).await;
    }

    #[tokio::test(start_paused = true)]
    async fn hover_fetches_stats_once() {
        let h = H::new(true);
        h.connect().await;
        h.session(103, false).await;
        sleep_ms(100).await;
        let s = h.now();
        assert!(s.loading, "loading while debouncing / fetching");
        assert_eq!(s.lcu, LcuState::ChampSelect);
        assert_eq!(s.labels.as_ref().unwrap().champion_name, "Ahri");
        h.session(103, false).await;
        h.session(103, false).await;
        settle().await;

        assert_eq!(h.stats.calls(), vec![(103, Some(Role::Mid))]);
        let s = h.now();
        assert!(!s.loading);
        assert_eq!(s.stats.as_ref().unwrap().champion_id, 103);
        assert_eq!(s.stats_error, None);
        assert_eq!(s.role, Some(Role::Mid));
        assert_eq!(s.patch.as_deref(), Some("26.10"));
        let labels = s.labels.unwrap();
        assert_eq!(labels.champion_name, "Ahri");
        assert_eq!(labels.item_names[&1056], "Anneau de Doran");
        assert_eq!(labels.spell_names[&4], "Saut éclair");
        assert!(h.rec.imports().is_empty(), "not locked: no import");
    }

    #[tokio::test(start_paused = true)]
    async fn rapid_hovers_are_debounced() {
        let h = H::new(true);
        h.connect().await;
        h.session(103, false).await;
        sleep_ms(100).await;
        h.session(61, false).await;
        settle().await;
        assert_eq!(h.stats.calls(), vec![(61, Some(Role::Mid))]);
        assert_eq!(h.now().stats.unwrap().champion_id, 61);
    }

    #[tokio::test(start_paused = true)]
    async fn lock_imports_once() {
        let h = H::new(true);
        h.connect().await;
        h.session(103, true).await;
        settle().await;
        for _ in 0..3 {
            h.session(103, true).await;
        }
        settle().await;
        assert_eq!(h.rec.imports(), vec![(103, Role::Mid, "Ahri".into())]);
        assert_eq!(h.stats.calls().len(), 1);
        let last = h.now().last_import.unwrap();
        assert_eq!(last.result.runes, PartResult::Ok);
        assert_eq!(last.result.items, PartResult::Error);
        assert!(last.at_ms > 0);
    }

    #[tokio::test(start_paused = true)]
    async fn lock_after_hover_imports_already_loaded_stats() {
        let h = H::new(true);
        h.connect().await;
        h.session(103, false).await;
        settle().await;
        assert!(h.rec.imports().is_empty());
        h.session(103, true).await;
        settle().await;
        assert_eq!(h.rec.imports(), vec![(103, Role::Mid, "Ahri".into())]);
        assert_eq!(h.stats.calls().len(), 1, "locking does not refetch");
    }

    #[tokio::test(start_paused = true)]
    async fn reimports_once_after_post_lock_trade() {
        let h = H::new(true);
        h.connect().await;
        h.session(103, true).await;
        settle().await;
        assert_eq!(h.rec.imports(), vec![(103, Role::Mid, "Ahri".into())]);

        // Trade: still locked, now on Orianna.
        h.session(61, true).await;
        sleep_ms(10).await;
        assert!(h.now().stats.is_none(), "103's stats are cleared at once");
        settle().await;
        for _ in 0..3 {
            h.session(61, true).await;
        }
        settle().await;

        assert_eq!(
            h.rec.imports(),
            vec![
                (103, Role::Mid, "Ahri".into()),
                (61, Role::Mid, "Orianna".into())
            ]
        );
        assert_eq!(h.now().stats.unwrap().champion_id, 61);
    }

    #[tokio::test(start_paused = true)]
    async fn slow_stale_fetch_never_overwrites_or_imports() {
        let h = H::new(true);
        h.stats
            .delays
            .lock()
            .unwrap()
            .insert(103, Duration::from_secs(3));
        h.connect().await;
        h.session(103, true).await;
        sleep_ms(1_000).await; // 103's fetch is in flight
        assert!(h.now().loading);
        h.session(61, true).await;
        sleep_ms(10_000).await; // both fetches done

        assert_eq!(
            h.stats.calls(),
            vec![(103, Some(Role::Mid)), (61, Some(Role::Mid))]
        );
        let s = h.now();
        assert_eq!(s.stats.unwrap().champion_id, 61);
        assert_eq!(s.labels.unwrap().champion_name, "Orianna");
        assert!(!s.loading);
        assert_eq!(h.rec.imports(), vec![(61, Role::Mid, "Orianna".into())]);
    }

    #[tokio::test(start_paused = true)]
    async fn stats_error_surfaces_in_state() {
        let h = H::new(true);
        h.stats
            .errors
            .lock()
            .unwrap()
            .insert(103, StatsErrorKind::NoData);
        h.connect().await;
        h.session(103, true).await;
        settle().await;
        let s = h.now();
        assert_eq!(s.stats_error, Some(StatsErrorKind::NoData));
        assert!(s.stats.is_none());
        assert!(!s.loading);
        assert_eq!(s.labels.unwrap().champion_name, "Ahri");
        h.command(Command::ImportNow).await;
        settle().await;
        assert!(h.rec.imports().is_empty());
        assert!(h.now().last_import.is_none());
    }

    #[tokio::test(start_paused = true)]
    async fn auto_import_off_but_import_now_imports() {
        let h = H::new(false);
        h.connect().await;
        h.session(103, true).await;
        settle().await;
        assert!(h.rec.imports().is_empty());
        h.command(Command::ImportNow).await;
        settle().await;
        assert_eq!(h.rec.imports().len(), 1);
        // ImportNow ignores the already-imported key.
        h.command(Command::ImportNow).await;
        settle().await;
        assert_eq!(h.rec.imports().len(), 2);
        assert!(h.now().last_import.is_some());
    }

    #[tokio::test(start_paused = true)]
    async fn import_now_without_stats_is_a_noop() {
        let h = H::new(true);
        h.command(Command::ImportNow).await;
        settle().await;
        h.connect().await;
        h.session(103, false).await;
        h.command(Command::ImportNow).await; // stats still loading
        settle().await;
        assert!(h.rec.imports().is_empty());
        assert!(h.now().last_import.is_none());
    }

    #[tokio::test(start_paused = true)]
    async fn imports_never_run_concurrently() {
        let h = H::new(false);
        h.rec.delay_ms.store(2_000, Ordering::SeqCst);
        h.connect().await;
        h.session(103, false).await;
        settle().await;
        for _ in 0..3 {
            h.command(Command::ImportNow).await;
        }
        sleep_ms(10_000).await;
        assert_eq!(h.rec.max_in_flight.load(Ordering::SeqCst), 1);
        // One running + one queued (repeated requests coalesce).
        assert_eq!(h.rec.imports().len(), 2);
    }

    #[tokio::test(start_paused = true)]
    async fn set_role_overrides_until_champion_changes() {
        let h = H::new(false);
        h.connect().await;
        h.session(103, false).await;
        settle().await;
        h.command(Command::SetRole(Role::Top)).await;
        settle().await;
        assert_eq!(h.now().role, Some(Role::Top));
        assert_eq!(h.now().stats.unwrap().role, Role::Top);
        h.session(103, false).await; // same champion: override kept
        settle().await;
        assert_eq!(h.now().role, Some(Role::Top));
        h.session(61, false).await;
        settle().await;
        assert_eq!(h.now().role, Some(Role::Mid));
        assert_eq!(
            h.stats.calls(),
            vec![
                (103, Some(Role::Mid)),
                (103, Some(Role::Top)),
                (61, Some(Role::Mid))
            ]
        );
    }

    #[tokio::test(start_paused = true)]
    async fn set_role_after_lock_reimports_for_new_role() {
        let h = H::new(true);
        h.connect().await;
        h.session(103, true).await;
        settle().await;
        h.command(Command::SetRole(Role::Top)).await;
        settle().await;
        assert_eq!(
            h.rec.imports(),
            vec![
                (103, Role::Mid, "Ahri".into()),
                (103, Role::Top, "Ahri".into())
            ]
        );
    }

    #[tokio::test(start_paused = true)]
    async fn lcu_state_follows_connection_and_session() {
        let h = H::new(true);
        sleep_ms(10).await;
        assert_eq!(h.now().lcu, LcuState::Disconnected);
        h.connect().await;
        sleep_ms(10).await;
        assert_eq!(h.now().lcu, LcuState::Connected);
        h.session(103, false).await;
        settle().await;
        let s = h.now();
        assert_eq!(s.lcu, LcuState::ChampSelect);
        assert_eq!(
            s.selection,
            Some(Selection {
                game_id: 77,
                champion_id: 103,
                role: Some(Role::Mid),
                locked: false
            })
        );
        h.send(LcuEvent::Session(None)).await;
        sleep_ms(10).await;
        let s = h.now();
        assert_eq!(s.lcu, LcuState::Connected);
        assert!(s.selection.is_none() && s.stats.is_none() && s.labels.is_none());
        assert!(!s.loading);
        h.session(103, false).await;
        sleep_ms(10).await;
        h.send(LcuEvent::Disconnected).await;
        settle().await;
        let s = h.now();
        assert_eq!(s.lcu, LcuState::Disconnected);
        assert!(s.selection.is_none() && s.stats.is_none());
        assert!(!s.loading);
    }

    #[tokio::test(start_paused = true)]
    async fn no_import_without_lcu_client() {
        let h = H::new(true);
        // Session without a prior Connected (no client to import through).
        h.session(103, true).await;
        settle().await;
        assert!(h.now().stats.is_some());
        assert!(h.rec.imports().is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn late_static_data_updates_labels_without_lcu_event() {
        let h = H::with_data(false, StaticData::default());
        h.connect().await;
        h.session(103, false).await;
        sleep_ms(100).await;
        let s = h.now();
        assert_eq!(s.labels.as_ref().unwrap().champion_name, "Champion 103");
        assert_eq!(s.patch, None);

        // Data Dragon arrives while the stats are still loading.
        let _ = h.data.send(Arc::new(static_data()));
        sleep_ms(10).await;
        let s = h.now();
        assert_eq!(s.labels.as_ref().unwrap().champion_name, "Ahri");
        assert_eq!(s.patch.as_deref(), Some("26.10"));

        // Once stats are in, a data refresh keeps the stats' patch and labels
        // still cover the build.
        settle().await;
        let _ = h.data.send(Arc::new(static_data()));
        sleep_ms(10).await;
        let s = h.now();
        assert!(s.stats.is_some());
        assert_eq!(s.labels.as_ref().unwrap().champion_name, "Ahri");
        assert_eq!(s.patch.as_deref(), Some("26.10"));
        assert_eq!(h.stats.calls().len(), 1, "no refetch on data change");
    }
}
