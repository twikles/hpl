//! Orchestrator: turns LCU champ-select events into stats fetches and
//! auto-imports, and publishes an [`AppState`] for the UI.

use crate::builds::BUILDS;
use crate::champselect::{
    assigned_champion, derive_draft, derive_selection, readable_seats, selected_skin,
    ASSIGNED_STABLE,
};
use crate::client::{LcuClient, LcuError};
use crate::connection::LcuEvent;
use crate::mastery::{champion_mastery, familiarity, mastery_of};
use crate::static_data::StaticData;
use crate::stats_cache::StatsCache;
use crate::stats_client::{StatsError, StatsSource};
use hpl_shared::{
    AppState, BuildChoice, ChampionMastery, ChampionStats, ChosenLane, DraftSeat, FlashKey,
    GameflowPhase, ImportParts, ImportResult, KnownLanes, LastImport, LcuState, OffRift,
    OffRiftMode, PartResult, Rated, Region, Role, RunePage, Selection, Settings, StatsErrorKind,
    Tier, TierRange,
};
use serde_json::Value;
use std::collections::HashMap;
use std::future::Future;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use std::time::Duration;
use tokio::sync::{mpsc, watch};
use tokio::time::Instant;

/// Delay between a selection change and the stats request.
const DEBOUNCE: Duration = Duration::from_millis(300);

/// A failed automatic import is tried once more after this long: the client
/// is often just busy for a moment.
const IMPORT_RETRY: Duration = Duration::from_secs(2);

/// Delays before refetching after an `Unreachable` / `Server` error, while the
/// target is unchanged; the last one repeats.
const RETRY_BACKOFF: [Duration; 4] = [
    Duration::from_secs(5),
    Duration::from_secs(15),
    Duration::from_secs(30),
    Duration::from_secs(60),
];

/// After this long without an answer, the last known build is shown — never
/// imported before the answer (see `provisional`).
const STALE_AFTER: Duration = Duration::from_secs(2);

/// Writes a build into the League client (the real LCU, or a fake in tests).
pub trait Importer: Send + Sync {
    fn import_all(
        &self,
        stats: &ChampionStats,
        champion_name: &str,
        flash: FlashKey,
        parts: ImportParts,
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
        parts: ImportParts,
    ) -> ImportResult {
        crate::importer::import_all(&self.0, stats, champion_name, flash, parts).await
    }
}

/// What the client says of the player's own rank.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct OwnRank {
    /// Account it belongs to (puuid); empty when unknown.
    pub account: String,
    pub tier: Option<Tier>,
}

/// Reads the player's own solo/duo tier (the real LCU, or a fake in tests).
/// No tier = unranked; an error leaves the known tier unchanged.
pub trait RankSource: Send + Sync {
    fn solo_tier(
        &self,
        client: LcuClient,
    ) -> impl Future<Output = Result<OwnRank, LcuError>> + Send;
}

/// The production rank source: `GET /lol-ranked/v1/current-ranked-stats`.
pub struct LcuRank;

impl RankSource for LcuRank {
    async fn solo_tier(&self, client: LcuClient) -> Result<OwnRank, LcuError> {
        let tier = crate::ranked::fetch_solo_tier(&client).await?;
        let account = crate::summoner::fetch_current_account(&client, 0).await;
        Ok(OwnRank {
            account: account.map(|a| a.puuid).unwrap_or_default(),
            tier,
        })
    }
}

/// Commands from the UI.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Command {
    /// Overrides the assigned role until the champion changes.
    SetRole(Role),
    /// Imports the current stats now (ignores the auto-import key). While the
    /// stats are in error it refetches them instead; no-op while they load.
    ImportNow,
    /// Refetches the current stats (e.g. after the server or rank-bracket
    /// settings changed).
    Refresh,
    /// Shows (and imports from then on) another variant of the current build.
    /// Choosing alone imports nothing.
    ChooseBuild(BuildChoice),
    /// Lane opponent named by the player, until champ select ends: the build
    /// against him replaces the one shown.
    SetOpponent(u32),
    /// My lane in the running game, named by the player.
    SetLane(ChosenLane),
}

/// The item suites the champion page offers, whatever the rune build: the
/// one in `core_items` first, then the other distinct ones (as `suitesOf`).
fn suites(stats: &ChampionStats) -> Vec<Rated<Vec<u32>>> {
    let same = |a: &[u32], b: &[u32]| a.len() == b.len() && a.iter().all(|i| b.contains(i));
    let own = &stats.core_items;
    if own.value.is_empty() || stats.core_variants.is_empty() {
        return Vec::new();
    }
    let first = stats
        .core_variants
        .iter()
        .find(|v| same(&v.value, &own.value))
        .unwrap_or(own);
    let mut kept = vec![Rated {
        value: own.value.clone(),
        games: first.games,
        win_rate: first.win_rate,
    }];
    for v in &stats.core_variants {
        if !kept.iter().any(|k| same(&k.value, &v.value)) {
            kept.push(v.clone());
        }
    }
    kept.truncate(SUITES);
    kept
}

/// The stats with the chosen build in place of the default one. `choice.runes`
/// is its rank in `stats.builds`; the first is already `runes` and `core_items`,
/// and an unknown rank keeps it. `choice.core` picks the items alone: 0 keeps
/// those of the build, `n` takes the nth item suite of that build, runes
/// untouched.
pub fn chosen(stats: &ChampionStats, choice: BuildChoice) -> ChampionStats {
    let mut out = stats.clone();
    let picked = (choice.runes as usize)
        .checked_sub(1)
        .and_then(|_| stats.builds.get(choice.runes as usize));
    if let Some(build) = picked {
        out.runes = Rated {
            value: build.runes.clone(),
            games: build.games,
            win_rate: build.win_rate,
        };
        out.core_items = Rated {
            value: build.core.clone(),
            games: build.games,
            win_rate: build.win_rate,
        };
        out.core_timings_min = Vec::new();
    }
    if let Some(rank) = (choice.core as usize).checked_sub(1) {
        // Suites of the build shown, as the page lists them.
        if let Some(suite) = suites(&out).into_iter().nth(rank) {
            out.core_items = suite;
            out.core_timings_min = Vec::new();
        }
    }
    if choice.page > 0 {
        if let Some(page) = rune_pages(&out).into_iter().nth(choice.page as usize) {
            out.runes = page;
        }
    }
    out
}

/// Rune pages offered at once.
const PAGES: usize = 3;

/// The page shown first, then the other most played ones.
fn rune_pages(stats: &ChampionStats) -> Vec<Rated<RunePage>> {
    let mut pages = vec![stats.runes.clone()];
    for page in &stats.rune_variants {
        if pages.len() < PAGES && pages.iter().all(|kept| kept.value != page.value) {
            pages.push(page.clone());
        }
    }
    pages
}

/// Item suites shown at once.
const SUITES: usize = 3;

/// The suite played against the opponent first, then the usual ones: naming an
/// opponent must not hide what is played otherwise. Each keeps the figures of
/// its own games; none known (an old server) is 0 game.
fn with_usual_suites(mut duel: ChampionStats, usual: &[Rated<Vec<u32>>]) -> ChampionStats {
    if duel.core_items.value.is_empty() {
        return duel;
    }
    let sorted = |core: &[u32]| {
        let mut items = core.to_vec();
        items.sort_unstable();
        items
    };
    let own = sorted(&duel.core_items.value);
    let first = duel
        .core_variants
        .iter()
        .find(|v| sorted(&v.value) == own)
        .map_or((0, 0.0), |v| (v.games, v.win_rate));
    let others = usual.iter().filter(|v| sorted(&v.value) != own);
    duel.core_variants = std::iter::once(Rated {
        value: duel.core_items.value.clone(),
        games: first.0,
        win_rate: first.1,
    })
    .chain(others.cloned())
    .take(SUITES)
    .collect();
    duel
}

/// The variant chosen on `old`, found again in `new` by its content (their
/// order follows the games, so the rank may move). The usual build otherwise.
fn same_choice(
    old: Option<&ChampionStats>,
    new: &ChampionStats,
    choice: BuildChoice,
) -> BuildChoice {
    let Some(old) = old else {
        return BuildChoice::default();
    };
    let rank = |found: Option<usize>| found.and_then(|r| u32::try_from(r).ok());
    // Runes and items are found again separately.
    let runes = old
        .builds
        .get(choice.runes as usize)
        .filter(|_| choice.runes > 0)
        .and_then(|was| {
            rank(
                new.builds
                    .iter()
                    .position(|b| b.runes == was.runes && b.core == was.core),
            )
        });
    let listed = |stats: &ChampionStats, runes| {
        suites(&chosen(
            stats,
            BuildChoice {
                runes,
                core: 0,
                page: 0,
            },
        ))
    };
    let core = (choice.core as usize)
        .checked_sub(1)
        .and_then(|i| listed(old, choice.runes).into_iter().nth(i))
        .and_then(|was| {
            rank(
                listed(new, runes.unwrap_or(0))
                    .iter()
                    .position(|s| s.value == was.value),
            )
        });
    let shown = |stats: &ChampionStats, runes| {
        rune_pages(&chosen(
            stats,
            BuildChoice {
                runes,
                core: 0,
                page: 0,
            },
        ))
    };
    let page = (choice.page > 0)
        .then(|| {
            shown(old, choice.runes)
                .into_iter()
                .nth(choice.page as usize)
        })
        .flatten()
        .and_then(|was| {
            rank(
                shown(new, runes.unwrap_or(0))
                    .iter()
                    .position(|p| p.value == was.value),
            )
        });
    BuildChoice {
        runes: runes.unwrap_or(0),
        core: core.map_or(0, |i| i + 1),
        page: page.unwrap_or(0),
    }
}

pub type ImporterFactory<I> = Arc<dyn Fn(LcuClient) -> I + Send + Sync>;

/// Spawns the orchestrator task. It stops when `events` closes or when every
/// state receiver is dropped. `data` may start empty ([`StaticData::default`])
/// and be filled later: labels are recomputed whenever it changes.
/// `rank` reads the player's solo/duo tier, used by the « Auto » rank bracket.
#[allow(clippy::too_many_arguments)] // une source par dépendance, remplaçable en test
pub fn spawn_orchestrator<S, I, R>(
    events: mpsc::Receiver<LcuEvent>,
    commands: mpsc::Receiver<Command>,
    stats: Arc<S>,
    importer_for: ImporterFactory<I>,
    rank: Arc<R>,
    mut data: watch::Receiver<Arc<StaticData>>,
    settings: Arc<RwLock<Settings>>,
    cache: Option<PathBuf>,
) -> watch::Receiver<AppState>
where
    S: StatsSource + 'static,
    I: Importer + 'static,
    R: RankSource + 'static,
{
    let current = data.borrow_and_update().clone();
    let bracket = {
        let s = settings.read().unwrap_or_else(|e| e.into_inner());
        TierRange::resolve(s.stats_bracket, None)
    };
    let (tx, rx) = watch::channel(initial_state(bracket));
    let (fetch_tx, fetch_rx) = mpsc::unbounded_channel();
    let (versus_tx, versus_rx) = mpsc::unbounded_channel();
    let (import_tx, import_rx) = mpsc::unbounded_channel();
    let (rank_tx, rank_rx) = mpsc::unbounded_channel();
    let (chroma_tx, chroma_rx) = mpsc::unbounded_channel();
    let (mastery_tx, mastery_rx) = mpsc::unbounded_channel();
    let orch = Orchestrator {
        app: initial_state(bracket),
        own_tier: None,
        own_tier_file: cache.as_ref().map(|p| p.with_file_name("own-tier.json")),
        stale_at: None,
        fetched_region: Region::default(),
        rank,
        rank_tx,
        chromas: Chromas::Unread,
        chroma_tx,
        masteries: HashMap::new(),
        mastery_tx,
        client: None,
        manual_role: None,
        target: None,
        mode: None,
        next_fetch: None,
        retries: 0,
        generation: 0,
        importing: false,
        importing_for: 0,
        import_now_queued: false,
        imported: None,
        attempt: None,
        retry: None,
        session: None,
        assigned: None,
        assigned_deadline: None,
        stats,
        importer_for,
        cache: StatsCache::open(cache),
        data: current,
        settings,
        fetch_tx,
        versus_tx,
        versus_asked: None,
        usual_suites: Vec::new(),
        import_outdated: false,
        import_tx,
    };
    tokio::spawn(orch.run(
        tx, events, commands, data, fetch_rx, versus_rx, import_rx, rank_rx, chroma_rx, mastery_rx,
    ));
    rx
}

fn initial_state(bracket: TierRange) -> AppState {
    AppState {
        lcu: LcuState::Disconnected,
        phase: GameflowPhase::Idle,
        queue_id: None,
        selection: None,
        role: None,
        opponent: None,
        stats: None,
        stats_error: None,
        stats_cached: false,
        loading: false,
        last_import: None,
        labels: None,
        patch: None,
        bracket: bracket.min,
        bracket_max: bracket.max,
        draft: None,
        build_choice: BuildChoice::default(),
        off_rift: None,
        imported_build: None,
        lanes: KnownLanes::default(),
    }
}

/// What the stats shown / being fetched are for: champion and requested role.
type Target = (u32, Option<Role>);

/// A finished fetch, tagged with the generation it was started for.
type Fetched = (u64, Result<ChampionStats, StatsError>);

/// Chroma id → skin id, read from the client once a skin is selected.
#[derive(Debug, Default)]
enum Chromas {
    #[default]
    Unread,
    Reading,
    Known(HashMap<u32, u32>),
    /// The client did not answer: skins are shown as they come.
    Failed,
}

impl Chromas {
    /// Number of the skin to show for the selected one; `None` while the
    /// chromas are being read.
    fn number(&self, skin: u32) -> Option<u32> {
        let skin = match self {
            Chromas::Unread | Chromas::Reading => return None,
            Chromas::Known(skins) => skins.get(&skin).copied().unwrap_or(skin),
            Chromas::Failed => skin,
        };
        Some(skin % 1000).filter(|n| *n != 0)
    }
}

/// Why an import starts.
enum Trigger {
    Auto,
    /// Asked by the player: never retried.
    Manual,
    /// Second and last automatic try, for the parts that failed.
    Retry(ImportParts),
}

/// What a first automatic import wrote, to try its failed parts again.
struct Attempt {
    /// [`import_key`] of the build.
    key: String,
    /// The parts to write, and what the settings asked for then.
    parts: ImportParts,
    asked: ImportParts,
    choice: BuildChoice,
}

/// What a matchup was asked for: `(generation, enemies, chosen by hand)`.
type MatchupKey = (u64, Vec<u32>, bool);
/// The answer about a matchup, with its question.
type Versus = (MatchupKey, Result<ChampionStats, StatsError>);

struct Orchestrator<S, I, R> {
    /// Derniers builds reçus, servis quand le serveur ne répond pas.
    cache: StatsCache,
    app: AppState,
    /// Player's solo/duo tier (last read from the client); `None` = unranked
    /// or unknown.
    own_tier: Option<Tier>,
    /// Where the tier behind « Auto » is remembered, beside the kept builds.
    own_tier_file: Option<PathBuf>,
    /// A read of the own tier has succeeded since start.
    /// Own-tier reads in flight.
    /// When the running fetch has lasted [`STALE_AFTER`] with nothing shown.
    stale_at: Option<Instant>,
    /// Bracket of the last fetch started for `target` (`None` before it).
    /// Region of the last fetch, for the builds kept.
    fetched_region: Region,
    rank: Arc<R>,
    /// Answers of own-tier reads; `None` = the read failed.
    rank_tx: mpsc::UnboundedSender<Option<OwnRank>>,
    chromas: Chromas,
    chroma_tx: mpsc::UnboundedSender<Option<HashMap<u32, u32>>>,
    /// Mastery of the champ select's players, by puuid (`None` = me); empty
    /// while it is read, or when it could not be.
    masteries: HashMap<Option<String>, Vec<ChampionMastery>>,
    mastery_tx: mpsc::UnboundedSender<(Option<String>, Vec<ChampionMastery>)>,
    client: Option<LcuClient>,
    /// `SetRole` override, valid while the champion stays the same.
    manual_role: Option<(u32, Role)>,
    target: Option<Target>,
    /// Map of `target` when it is not Summoner's Rift.
    mode: Option<OffRiftMode>,
    /// When the next fetch for `target` fires (debounce or error retry).
    next_fetch: Option<Instant>,
    /// Failed fetches in a row for `target` (indexes [`RETRY_BACKOFF`]).
    retries: usize,
    /// Bumped on every target change / refresh: results of older fetches are
    /// dropped.
    generation: u64,
    importing: bool,
    /// Champion the running (or last) import writes.
    importing_for: u32,
    /// An `ImportNow` arrived while an import was running.
    import_now_queued: bool,
    /// [`import_key`] of what was last written into the client: an earlier
    /// champion or role taken back is written again.
    imported: Option<String>,
    /// The first automatic import in flight.
    attempt: Option<Attempt>,
    /// Its failed parts, and when to write them again.
    retry: Option<(Instant, Attempt)>,
    /// Latest champ-select session (re-read when the assignment becomes stable).
    session: Option<Value>,
    /// Champion assigned without a pick turn (ARAM...) and since when.
    assigned: Option<(u32, Instant)>,
    /// When the assigned champion counts as locked.
    assigned_deadline: Option<Instant>,
    stats: Arc<S>,
    importer_for: ImporterFactory<I>,
    /// Latest static data (see `on_data`).
    data: Arc<StaticData>,
    settings: Arc<RwLock<Settings>>,
    fetch_tx: mpsc::UnboundedSender<Fetched>,
    versus_tx: mpsc::UnboundedSender<Versus>,
    /// Last matchup asked, so that each is asked once.
    versus_asked: Option<MatchupKey>,
    /// Item suites of the usual build, kept while one against an opponent shows.
    usual_suites: Vec<Rated<Vec<u32>>>,
    /// The import in progress is of a build no longer shown.
    import_outdated: bool,
    import_tx: mpsc::UnboundedSender<ImportResult>,
}

async fn sleep_until(deadline: Option<Instant>) {
    match deadline {
        Some(d) => tokio::time::sleep_until(d).await,
        None => std::future::pending().await,
    }
}

impl<S, I, R> Orchestrator<S, I, R>
where
    S: StatsSource + 'static,
    I: Importer + 'static,
    R: RankSource + 'static,
{
    #[allow(clippy::too_many_arguments)]
    async fn run(
        mut self,
        tx: watch::Sender<AppState>,
        mut events: mpsc::Receiver<LcuEvent>,
        mut commands: mpsc::Receiver<Command>,
        mut data: watch::Receiver<Arc<StaticData>>,
        mut fetch_rx: mpsc::UnboundedReceiver<Fetched>,
        mut versus_rx: mpsc::UnboundedReceiver<Versus>,
        mut import_rx: mpsc::UnboundedReceiver<ImportResult>,
        mut rank_rx: mpsc::UnboundedReceiver<Option<OwnRank>>,
        mut chroma_rx: mpsc::UnboundedReceiver<Option<HashMap<u32, u32>>>,
        mut mastery_rx: mpsc::UnboundedReceiver<(Option<String>, Vec<ChampionMastery>)>,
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
                _ = sleep_until(self.next_fetch) => self.start_fetch(),
                _ = sleep_until(self.stale_at) => self.on_stale(),
                _ = sleep_until(self.assigned_deadline) => {
                    self.assigned_deadline = None;
                    self.apply_session();
                }
                Some(fetched) = fetch_rx.recv() => self.on_fetched(fetched),
                Some(versus) = versus_rx.recv() => self.on_versus(versus),
                Some(result) = import_rx.recv() => self.on_imported(result),
                _ = sleep_until(self.retry.as_ref().map(|r| r.0)) => self.retry_import(),
                Some(read) = rank_rx.recv() => self.on_own_tier(read),
                Some((player, list)) = mastery_rx.recv() => {
                    // A late answer for a champ select already over is dropped.
                    if let Some(kept) = self.masteries.get_mut(&player) {
                        *kept = list;
                        self.tag_allies();
                    }
                }
                Some(read) = chroma_rx.recv() => {
                    self.chromas = read.map_or(Chromas::Failed, Chromas::Known);
                    let skin = self.my_skin();
                    if let Some(draft) = &mut self.app.draft {
                        draft.my_skin = skin;
                    }
                }
            }
            // The settings may have changed since the last event.
            let bracket = self.bracket();
            self.app.bracket = bracket.min;
            self.app.bracket_max = bracket.max;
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

    /// Bracket to request: the setting, or (Auto) the player's own tier.
    fn bracket(&self) -> TierRange {
        TierRange::resolve(self.settings().stats_bracket, self.own_tier)
    }

    /// Number of the skin the player selected; the first one starts the read of
    /// the chromas.
    fn my_skin(&mut self) -> Option<u32> {
        let skin = self.session.as_ref().and_then(selected_skin)?;
        if matches!(self.chromas, Chromas::Unread) {
            if let Some(client) = self.client.clone() {
                self.chromas = Chromas::Reading;
                let tx = self.chroma_tx.clone();
                tokio::spawn(async move {
                    let _ = tx.send(crate::collection::fetch_chroma_skins(&client).await);
                });
            }
        }
        self.chromas.number(skin)
    }

    /// Reads the player's solo/duo tier in the background (`on_own_tier`).
    fn read_own_tier(&mut self) {
        let Some(client) = self.client.clone() else {
            return;
        };
        let rank = self.rank.clone();
        let tx = self.rank_tx.clone();
        tokio::spawn(async move {
            let _ = tx.send(rank.solo_tier(client).await.ok());
        });
    }

    /// Answer of an own-tier read (`None` = failed: the known tier stays, a
    /// timeout is not « unranked »).
    fn on_own_tier(&mut self, read: Option<OwnRank>) {
        if let Some(OwnRank { account, tier }) = read {
            let kept = self.own_tier_file.as_deref();
            self.own_tier = crate::own_tier::settle(kept, &account, tier, now_ms());
        }
    }

    fn on_event(&mut self, ev: LcuEvent) {
        match ev {
            LcuEvent::Connected(client) => {
                self.client = Some(client);
                self.read_own_tier();
                self.app.lcu = LcuState::Connected;
                self.maybe_auto_import();
            }
            LcuEvent::Disconnected => {
                self.client = None;
                self.app.lcu = LcuState::Disconnected;
                self.app.phase = GameflowPhase::Idle;
                self.app.queue_id = None;
                self.clear_session();
                self.set_selection(None);
            }
            LcuEvent::Gameflow { phase, queue_id } => {
                // The game these lanes were for is over or never started.
                if matches!(
                    phase,
                    GameflowPhase::Lobby
                        | GameflowPhase::Matchmaking
                        | GameflowPhase::ReadyCheck
                        | GameflowPhase::EndOfGame
                ) {
                    self.app.lanes = KnownLanes::default();
                }
                self.app.phase = phase;
                self.app.queue_id = queue_id;
                self.tag_allies();
                // The queue may arrive after the session.
                if self.target.is_some() {
                    self.refresh_target();
                    self.maybe_auto_import();
                }
            }
            LcuEvent::Session(None) => {
                self.app.lcu = LcuState::Connected;
                // Champ select is over: the next one may reuse the same key
                // (custom games always report gameId 0).
                self.imported = None;
                self.clear_session();
                self.set_selection(None);
            }
            LcuEvent::Session(Some(session)) => {
                if self.app.lcu != LcuState::ChampSelect {
                    // A new champ select: the rank may have changed since.
                    self.read_own_tier();
                    self.app.imported_build = None;
                    self.app.lanes = KnownLanes::default();
                    if matches!(self.chromas, Chromas::Failed) {
                        self.chromas = Chromas::Unread;
                    }
                }
                self.app.lcu = LcuState::ChampSelect;
                self.session = Some(session);
                self.apply_session();
            }
        }
    }

    fn clear_session(&mut self) {
        // Nothing is written once champ select is over.
        self.attempt = None;
        self.retry = None;
        self.session = None;
        self.assigned = None;
        self.assigned_deadline = None;
        self.app.draft = None;
        self.masteries.clear();
        self.app.opponent = None;
    }

    /// Puts "first time" / "rarely played" on the seats that may carry it, and
    /// starts the reads still missing.
    fn tag_allies(&mut self) {
        let (Some(session), Some(draft)) = (&self.session, &mut self.app.draft) else {
            return;
        };
        for pick in &mut draft.allies {
            pick.familiarity = None;
        }
        for (seat, player) in readable_seats(session, self.app.queue_id) {
            let Some(pick) = draft.allies.get_mut(seat) else {
                continue;
            };
            if let Some(list) = self.masteries.get(&player) {
                pick.familiarity = familiarity(list, pick.champion_id);
            } else if let Some(client) = self.client.clone() {
                self.masteries.insert(player.clone(), Vec::new());
                let tx = self.mastery_tx.clone();
                tokio::spawn(async move {
                    let list = match &player {
                        Some(puuid) => mastery_of(&client, puuid).await,
                        None => champion_mastery(&client).await,
                    };
                    let _ = tx.send((player, list));
                });
            }
        }
    }

    /// Derives the selection from the stored session. A champion assigned
    /// without a pick turn (ARAM...) counts as locked once it stayed the same
    /// for [`ASSIGNED_STABLE`]; a reroll or swap restarts the wait and allows
    /// a new import of a champion seen before.
    fn apply_session(&mut self) {
        let my_skin = self.my_skin();
        let Some(session) = &self.session else {
            return;
        };
        let mut selection = derive_selection(session);
        let mut draft = derive_draft(session);
        draft.my_skin = my_skin;
        if self.settings().hide_hovers {
            for pick in draft.allies.iter_mut().chain(&mut draft.enemies) {
                if pick.hovering && !pick.me {
                    pick.champion_id = 0;
                    pick.hovering = false;
                }
            }
        }
        self.app.draft = Some(draft);
        self.tag_allies();
        let Some(session) = &self.session else {
            return;
        };
        match assigned_champion(session) {
            Some(champion) => {
                if self.assigned.map(|(c, _)| c) != Some(champion) {
                    self.assigned = Some((champion, Instant::now()));
                    self.imported = None;
                }
            }
            None => self.assigned = None,
        }
        self.assigned_deadline = None;
        if let (Some(sel), Some((champion, since))) = (selection.as_mut(), self.assigned) {
            if sel.champion_id == champion {
                let ready = since + ASSIGNED_STABLE;
                if Instant::now() >= ready {
                    sel.locked = true;
                } else {
                    self.assigned_deadline = Some(ready);
                }
            }
        }
        self.set_selection(selection);
        self.keep_lanes();
        self.maybe_versus();
    }

    /// Remembers my team's lanes, swaps included, for the game that follows.
    fn keep_lanes(&mut self) {
        let Some(draft) = &self.app.draft else {
            return;
        };
        let role = self.app.role;
        self.app.lanes.draft = draft
            .allies
            .iter()
            .filter(|p| p.champion_id != 0)
            .map(|p| DraftSeat {
                champion_id: p.champion_id,
                role: if p.me { role.or(p.role) } else { p.role },
                me: p.me,
            })
            .collect();
    }

    /// Asks for the build against the lane opponent once enemies are locked
    /// (setting « toujours prendre le matchup »); the server says which of
    /// them is in my lane. Only after the usual build is shown.
    fn maybe_versus(&mut self) {
        let pick = self.app.opponent;
        // A variant picked by the player is not replaced under their hand,
        // unless they name the opponent themselves.
        let auto =
            self.settings().always_matchup && self.app.build_choice == BuildChoice::default();
        if self.app.stats_cached || (pick.is_none() && !auto) {
            return;
        }
        let (Some((champion, role)), Some(shown)) = (self.target, self.app.stats.as_ref()) else {
            return;
        };
        let Some(role) = role.or(pick.map(|_| shown.role)) else {
            return;
        };
        let mut enemies: Vec<u32> = self
            .app
            .draft
            .iter()
            .flat_map(|d| &d.enemies)
            .filter(|p| p.champion_id != 0 && !p.hovering)
            .map(|p| p.champion_id)
            .collect();
        enemies.sort_unstable();
        if let Some(pick) = pick {
            enemies = vec![pick];
        }
        let asked = (self.generation, enemies, pick.is_some());
        if asked.1.is_empty() || self.versus_asked.as_ref() == Some(&asked) {
            return;
        }
        self.versus_asked = Some(asked.clone());
        let source = self.stats.clone();
        let tx = self.versus_tx.clone();
        tokio::spawn(async move {
            let result =
                crate::builds::duel(&*source, champion, role, asked.1.clone(), asked.2).await;
            let _ = tx.send((asked, result));
        });
    }

    fn on_versus(&mut self, (asked, result): Versus) {
        // Stale (selection or enemies moved on) or refused: what is shown stays.
        if asked.0 != self.generation
            || self.versus_asked.as_ref() != Some(&asked)
            || (!asked.2 && self.app.build_choice != BuildChoice::default())
        {
            return;
        }
        if asked.2 && result.is_err() {
            // The name must not promise a build that did not come; it can be
            // picked again.
            self.app.opponent = None;
            self.versus_asked = None;
        }
        let (Ok(stats), Some(shown)) = (result, self.app.stats.as_ref()) else {
            return;
        };
        let (new, old) = (
            stats.versus.map(|v| v.champion_id),
            shown.versus.map(|v| v.champion_id),
        );
        if new == old {
            return;
        }
        // Another opponent (or none any more): that build is imported again.
        self.imported = None;
        self.import_outdated = self.importing;
        self.app.last_import = None;
        self.show(stats, false);
    }

    fn on_command(&mut self, cmd: Command) {
        match cmd {
            Command::SetRole(role) => {
                if let Some(sel) = &self.app.selection {
                    self.manual_role = Some((sel.champion_id, role));
                    // The import was the previous role's build.
                    self.app.last_import = None;
                    self.refresh_target();
                    self.keep_lanes();
                }
            }
            Command::SetLane(lane) => self.app.lanes.chosen = Some(lane),
            Command::ImportNow => {
                if self.app.stats_error.is_some() {
                    self.refetch();
                } else if self.importing {
                    self.import_now_queued = true;
                } else {
                    self.import_now();
                }
            }
            Command::SetOpponent(champion) => {
                let picked = |d: &hpl_shared::Draft| {
                    d.enemies
                        .iter()
                        .any(|p| p.champion_id == champion && !p.hovering)
                };
                if champion != 0 && self.app.draft.as_ref().is_some_and(picked) {
                    self.app.opponent = Some(champion);
                    self.maybe_versus();
                }
            }
            Command::Refresh => self.refetch(),
            Command::ChooseBuild(choice) => {
                // The shown import is the other build's.
                if choice != self.app.build_choice {
                    self.app.last_import = None;
                }
                self.app.build_choice = choice;
                // The overlay shows the choice at once, imported or not.
                if let Some((_, build)) = self.importable() {
                    let build = chosen(build, choice);
                    self.app.imported_build = Some(build);
                }
            }
        }
    }

    fn set_selection(&mut self, selection: Option<Selection>) {
        let champion = selection.as_ref().map(|s| s.champion_id);
        if self.manual_role.is_some_and(|(c, _)| Some(c) != champion) {
            self.manual_role = None;
        }
        let previous = self.app.selection.as_ref().map(|s| s.champion_id);
        if champion.is_none() || champion != previous {
            // The shown import result belongs to the previous champion.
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
        let mode = target.and_then(|_| self.off_rift_mode());
        let target = target.map(|(c, r)| (c, r.filter(|_| mode.is_none())));
        self.app.role = target.and_then(|(_, r)| r);
        if target == self.target && mode == self.mode {
            return;
        }
        self.target = target;
        self.mode = mode;
        self.app.off_rift = mode.map(|mode| OffRift { mode });
        // « Importer » en attente visait ce qui était affiché.
        self.import_now_queued = false;
        self.stale_at = None;
        self.generation += 1;
        self.retries = 0;
        self.app.stats = None;
        self.app.stats_error = None;
        self.app.stats_cached = false;
        self.app.build_choice = BuildChoice::default();
        match target {
            None => {
                self.next_fetch = None;
                self.app.loading = false;
                self.app.labels = None;
                self.app.patch = None;
            }
            Some((champion, _)) => {
                // ARAM and Arena: the server has no figure, nothing to ask.
                let asks = mode.is_none();
                self.next_fetch = asks.then(|| Instant::now() + DEBOUNCE);
                self.app.loading = asks;
                self.app.labels = Some(self.data.labels_for(champion, None));
                let patch = self.data.patch();
                self.app.patch = (!patch.is_empty()).then_some(patch);
            }
        }
    }

    /// By the queue; while it is unknown, a bench means ARAM.
    fn off_rift_mode(&self) -> Option<OffRiftMode> {
        match self.app.queue_id {
            Some(queue) => OffRiftMode::of_queue(queue),
            None => self
                .session
                .as_ref()
                .and_then(|s| s.get("benchEnabled")?.as_bool())
                .filter(|bench| *bench)
                .map(|_| OffRiftMode::Aram),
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

    /// Fetches the current target again right away (settings changed, or the
    /// user asked). Results of a fetch already in flight are dropped.
    fn refetch(&mut self) {
        if self.target.is_none() || self.mode.is_some() {
            return;
        }
        self.generation += 1;
        self.retries = 0;
        self.app.stats_error = None;
        self.app.loading = true;
        self.stale_at = None;
        self.next_fetch = Some(Instant::now());
    }

    fn start_fetch(&mut self) {
        self.next_fetch = None;
        let Some((champion, role)) = self.target else {
            return;
        };
        let generation = self.generation;
        self.fetched_region = self.settings().region;
        // Not while retrying after an error already said.
        self.stale_at = (self.app.stats.is_none() && self.app.stats_error.is_none())
            .then(|| Instant::now() + STALE_AFTER);
        let source = self.stats.clone();
        let tx = self.fetch_tx.clone();
        tokio::spawn(async move {
            let result = crate::builds::usual(&*source, champion, role).await;
            let _ = tx.send((generation, result));
        });
    }

    /// The server is slow: the last known build is better than an empty page.
    fn on_stale(&mut self) {
        self.stale_at = None;
        let Some((champion, role)) = self.target else {
            return;
        };
        if let Some(stats) = self.cache.get(self.fetched_region, champion, role, BUILDS) {
            self.show(stats, true);
        }
    }

    /// The build shown is a kept one and the server has not answered yet:
    /// nothing is written from it.
    fn provisional(&self) -> bool {
        self.app.stats_cached && self.app.loading
    }

    /// Waits longer after each failure in a row of an absent server.
    fn retry_later(&mut self) {
        let delay = RETRY_BACKOFF[self.retries.min(RETRY_BACKOFF.len() - 1)];
        self.retries += 1;
        self.next_fetch = Some(Instant::now() + delay);
    }

    fn on_fetched(&mut self, (generation, result): Fetched) {
        if generation != self.generation {
            return; // stale: the selection moved on since this fetch started
        }
        self.app.loading = false;
        self.stale_at = None;
        let Some((champion, role)) = self.target else {
            return;
        };
        match result {
            Ok(stats) => {
                self.retries = 0;
                self.cache.put(self.fetched_region, role, BUILDS, &stats);
                self.show(stats, false);
                self.maybe_versus();
            }
            Err(StatsError(kind)) => {
                let away = matches!(kind, StatsErrorKind::Unreachable | StatsErrorKind::Server);
                if away {
                    self.retry_later();
                }
                // Serveur absent : le dernier build connu vaut mieux que rien.
                // Un refus (clé, pas de données) n'est jamais masqué.
                match self
                    .cache
                    .get(self.fetched_region, champion, role, BUILDS)
                    .filter(|_| away)
                {
                    Some(stats) => self.show(stats, true),
                    None => {
                        self.app.stats = None;
                        self.app.stats_cached = false;
                        self.app.stats_error = Some(kind);
                    }
                }
            }
        }
    }

    fn show(&mut self, mut stats: ChampionStats, cached: bool) {
        if stats.versus.is_some() {
            stats = with_usual_suites(stats, &self.usual_suites);
        } else {
            self.usual_suites = stats.core_variants.clone();
        }
        self.app.build_choice = same_choice(self.app.stats.as_ref(), &stats, self.app.build_choice);
        self.app.labels = Some(self.data.labels_for(stats.champion_id, Some(&stats)));
        self.app.patch = Some(stats.patch.clone());
        self.app.stats = Some(stats);
        self.app.stats_cached = cached;
        self.app.stats_error = None;
        self.maybe_auto_import();
    }

    /// Current build if it belongs to the selected champion; never away from
    /// Summoner's Rift.
    fn importable(&self) -> Option<(&Selection, &ChampionStats)> {
        if self.provisional() || self.app.off_rift.is_some() {
            return None;
        }
        let sel = self.app.selection.as_ref()?;
        let stats = self.app.stats.as_ref()?;
        (stats.champion_id == sel.champion_id && self.client.is_some()).then_some((sel, stats))
    }

    fn maybe_auto_import(&mut self) {
        if self.importing || !self.settings().auto_import {
            return;
        }
        let Some((sel, build)) = self.importable() else {
            return;
        };
        if !sel.locked {
            return;
        }
        let key = import_key(sel, build);
        if self.imported.as_ref() == Some(&key) {
            return;
        }
        self.start_import(Trigger::Auto);
    }

    fn import_now(&mut self) {
        if self.importable().is_some() {
            self.start_import(Trigger::Manual);
        }
    }

    fn start_import(&mut self, trigger: Trigger) {
        let Some((sel, build)) = self.importable() else {
            return;
        };
        let key = import_key(sel, build);
        let stats = chosen(build, self.app.build_choice);
        let champion = stats.champion_id;
        let Some(client) = self.client.clone() else {
            return;
        };
        self.imported = Some(key.clone());
        self.app.imported_build = Some(stats.clone());
        let name = self.data.known_champion_name(champion);
        let settings = self.settings();
        let (flash, asked) = (settings.flash_key, settings.import_parts());
        // Any new import replaces a waiting retry.
        self.retry = None;
        self.attempt = None;
        let second = matches!(trigger, Trigger::Retry(_));
        let parts = match trigger {
            Trigger::Retry(failed) => failed,
            Trigger::Auto | Trigger::Manual => asked,
        };
        if matches!(trigger, Trigger::Auto) {
            self.attempt = Some(Attempt {
                key,
                parts,
                asked,
                choice: self.app.build_choice,
            });
        }
        let importer = (self.importer_for)(client);
        let tx = self.import_tx.clone();
        self.importing = true;
        self.import_outdated = false;
        self.importing_for = champion;
        tokio::spawn(async move {
            let started = Instant::now();
            let result = importer.import_all(&stats, &name, flash, parts).await;
            tracing::info!(
                champion,
                second,
                ms = started.elapsed().as_millis() as u64,
                runes = ?result.runes,
                spells = ?result.spells,
                items = ?result.items,
                "import"
            );
            let _ = tx.send(result);
        });
    }

    /// Keeps the failed parts of a first automatic import for a second try,
    /// if its build is still the one to write.
    fn plan_retry(&mut self, mut attempt: Attempt, result: &ImportResult) {
        let failed = |part: PartResult, sent: bool| sent && part == PartResult::Error;
        attempt.parts = ImportParts {
            runes: failed(result.runes, attempt.parts.runes),
            spells: failed(result.spells, attempt.parts.spells),
            items: failed(result.items, attempt.parts.items),
            ..attempt.parts
        };
        let any = attempt.parts.runes || attempt.parts.spells || attempt.parts.items;
        if any && self.still_wanted(&attempt) {
            self.retry = Some((Instant::now() + IMPORT_RETRY, attempt));
        }
    }

    /// Same game, champion, role and variant, still locked in champ select,
    /// and the settings unchanged.
    fn still_wanted(&self, attempt: &Attempt) -> bool {
        let settings = self.settings();
        self.app.lcu == LcuState::ChampSelect
            && settings.auto_import
            && settings.import_parts() == attempt.asked
            && self.app.build_choice == attempt.choice
            && self.imported.as_ref() == Some(&attempt.key)
            && self
                .importable()
                .is_some_and(|(sel, build)| sel.locked && import_key(sel, build) == attempt.key)
    }

    fn retry_import(&mut self) {
        let Some((_, attempt)) = self.retry.take() else {
            return;
        };
        if !self.importing && self.still_wanted(&attempt) {
            self.start_import(Trigger::Retry(attempt.parts));
        }
    }

    fn on_imported(&mut self, result: ImportResult) {
        self.importing = false;
        let attempt = self.attempt.take();
        // A slow import may end after the champion changed: its result says
        // nothing about the one now shown; same for the build of another opponent.
        let shown = self.app.selection.as_ref().map(|s| s.champion_id);
        if shown.is_none_or(|c| c == self.importing_for)
            && !std::mem::take(&mut self.import_outdated)
        {
            self.app.last_import = Some(LastImport {
                at_ms: now_ms(),
                result: result.clone(),
            });
        }
        if std::mem::take(&mut self.import_now_queued) {
            self.import_now();
        } else {
            self.maybe_auto_import();
        }
        // Not if another import just started.
        if let Some(attempt) = attempt.filter(|_| !self.importing) {
            self.plan_retry(attempt, &result);
        }
    }
}

/// Includes the bracket: stats refetched for another bracket (own tier read
/// late, setting changed) are imported again, once.
fn import_key(sel: &Selection, stats: &ChampionStats) -> String {
    format!(
        "{}:{}:{:?}:{:?}:{:?}",
        sel.game_id, stats.champion_id, stats.role, stats.bracket, stats.bracket_max
    )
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
    use hpl_shared::{Bracket, PartResult, Rated, RunePage, Skill, Tier};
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
            core_baseline: None,
            core_timings_min: vec![11],
            boots: None,
            skill_path: rated(vec![Skill::Q]),
            skill_max_order: [Skill::Q, Skill::W, Skill::E],
            bracket: Bracket::Diamond,
            bracket_max: None,
            rune_variants: vec![],
            core_variants: vec![rated(vec![6655])],
            builds: Vec::new(),
            role_share: vec![],
            versus: None,
        }
    }

    #[derive(Default)]
    struct FakeStats {
        calls: Mutex<Vec<Target>>,
        brackets: Mutex<Vec<TierRange>>,
        delays: Mutex<HashMap<u32, Duration>>,
        errors: Mutex<HashMap<u32, StatsErrorKind>>,
        variants: Mutex<bool>,
        versus: Mutex<Vec<Vec<u32>>>,
    }

    impl FakeStats {
        fn calls(&self) -> Vec<Target> {
            self.calls.lock().unwrap().clone()
        }
        fn brackets(&self) -> Vec<TierRange> {
            self.brackets.lock().unwrap().clone()
        }
    }

    /// Own solo/duo tier served to the orchestrator, after `delay_ms`;
    /// with `fail`, the read errors instead (client not ready, timeout).
    #[derive(Default)]
    struct FakeRank {
        tier: Mutex<Option<Tier>>,
        fail: std::sync::atomic::AtomicBool,
        delay_ms: AtomicUsize,
        calls: AtomicUsize,
    }

    impl RankSource for FakeRank {
        async fn solo_tier(&self, _client: LcuClient) -> Result<OwnRank, LcuError> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            let delay = self.delay_ms.load(Ordering::SeqCst) as u64;
            tokio::time::sleep(Duration::from_millis(delay.max(5))).await;
            if self.fail.load(Ordering::SeqCst) {
                return Err(LcuError::Http(500));
            }
            Ok(OwnRank {
                account: "me".into(),
                tier: *self.tier.lock().unwrap(),
            })
        }
    }

    /// Unbounded bracket (« X et au-dessus »).
    fn up(b: Bracket) -> TierRange {
        b.into()
    }

    fn range(min: Bracket, max: Tier) -> TierRange {
        TierRange {
            min,
            max: Some(max),
        }
    }

    impl StatsSource for FakeStats {
        async fn versus(
            &self,
            champion_id: u32,
            role: Role,
            _bracket: TierRange,
            enemies: Vec<u32>,
            chosen: bool,
        ) -> Result<ChampionStats, StatsError> {
            self.versus.lock().unwrap().push(enemies.clone());
            tokio::time::sleep(Duration::from_millis(50)).await;
            if enemies == [666] {
                return Err(StatsError(StatsErrorKind::Unreachable));
            }
            let mut stats = stats_for(champion_id, role);
            if enemies.contains(&238) {
                stats.start_items = rated(vec![1054]);
                stats.versus = Some(hpl_shared::Versus {
                    champion_id: 238,
                    games: 40,
                    all_ranks: None,
                });
            }
            // Named by the player: his usual lane does not matter.
            if chosen && enemies == [245] {
                stats.start_items = rated(vec![1055]);
                stats.core_items = rated(vec![3157]);
                stats.versus = Some(hpl_shared::Versus {
                    champion_id: 245,
                    games: 30,
                    all_ranks: None,
                });
            }
            Ok(stats)
        }

        async fn stats(
            &self,
            champion_id: u32,
            role: Option<Role>,
            bracket: TierRange,
        ) -> Result<ChampionStats, StatsError> {
            self.calls.lock().unwrap().push((champion_id, role));
            self.brackets.lock().unwrap().push(bracket);
            let delay = self.delays.lock().unwrap().get(&champion_id).copied();
            let error = self.errors.lock().unwrap().get(&champion_id).copied();
            tokio::time::sleep(delay.unwrap_or(Duration::from_millis(50))).await;
            match error {
                Some(kind) => Err(StatsError(kind)),
                None => Ok(ChampionStats {
                    bracket: bracket.min,
                    bracket_max: bracket.max,
                    ..if *self.variants.lock().unwrap() {
                        with_variants(champion_id)
                    } else {
                        stats_for(champion_id, role.unwrap_or(Role::Mid))
                    }
                }),
            }
        }
    }

    #[derive(Default)]
    struct Recorder {
        imports: Mutex<Vec<(u32, Role, String)>>,
        in_flight: AtomicUsize,
        max_in_flight: AtomicUsize,
        delay_ms: AtomicUsize,
        /// `(first rune, core items)` of each import.
        builds: Mutex<Vec<(u32, Vec<u32>)>>,
        /// `ImportParts` received by each import.
        parts: Mutex<Vec<ImportParts>>,
        /// What the next imports fail on, `(runes, spells, items)`; all
        /// succeeds once empty.
        failures: Mutex<std::collections::VecDeque<(bool, bool, bool)>>,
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
            parts: ImportParts,
        ) -> ImportResult {
            let r = &self.0;
            r.parts.lock().unwrap().push(parts);
            r.builds.lock().unwrap().push((
                stats.runes.value.perk_ids[0],
                stats.core_items.value.clone(),
            ));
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
            // As the real importer: a part not asked reports `Ok`.
            let (runes, spells, items) = r.failures.lock().unwrap().pop_front().unwrap_or_default();
            let part = |failed: bool, asked: bool| {
                if failed && asked {
                    PartResult::Error
                } else {
                    PartResult::Ok
                }
            };
            ImportResult {
                runes: part(runes, parts.runes),
                spells: part(spells, parts.spells),
                items: part(items, parts.items),
                runes_error: None,
                spells_error: None,
                items_error: None,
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
        rank: Arc<FakeRank>,
        settings: Arc<RwLock<Settings>>,
    }

    impl H {
        fn new(auto_import: bool) -> H {
            H::with_data(auto_import, static_data())
        }

        /// `stats_bracket` is the « Rang des stats » setting (`None` = Auto),
        /// `own` the player's solo/duo tier served by the fake client.
        fn ranked(stats_bracket: Option<Bracket>, own: Option<Tier>) -> H {
            let h = H::new(true);
            h.settings.write().unwrap().stats_bracket = stats_bracket;
            *h.rank.tier.lock().unwrap() = own;
            h
        }

        fn with_data(auto_import: bool, data: StaticData) -> H {
            H::with_cache(auto_import, data, None)
        }

        fn with_cache(auto_import: bool, data: StaticData, cache: Option<PathBuf>) -> H {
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
            let rank = Arc::new(FakeRank::default());
            let state = spawn_orchestrator(
                events,
                commands,
                stats.clone(),
                factory,
                rank.clone(),
                data_rx,
                settings.clone(),
                cache,
            );
            H {
                ev,
                cmd,
                state,
                stats,
                rec,
                data,
                rank,
                settings,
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

    fn with_variants(champion_id: u32) -> ChampionStats {
        let mut stats = stats_for(champion_id, Role::Mid);
        let mut page = stats.runes.value.clone();
        page.perk_ids[0] = 8128;
        let build = |runes: &hpl_shared::RunePage, core: Vec<u32>| hpl_shared::BuildOption {
            runes: runes.clone(),
            core,
            games: 100,
            win_rate: 0.5,
        };
        stats.builds = vec![
            build(&stats.runes.value, stats.core_items.value.clone()),
            build(&page, vec![3089, 4645, 3020]),
        ];
        stats
    }

    #[test]
    fn a_choice_swaps_runes_and_core_and_ignores_missing_builds() {
        let stats = with_variants(103);
        let pick = |runes, core| {
            chosen(
                &stats,
                BuildChoice {
                    runes,
                    core,
                    page: 0,
                },
            )
        };
        assert_eq!(pick(0, 0), stats);
        let both = pick(1, 0);
        assert_eq!(both.runes.value.perk_ids[0], 8128);
        assert_eq!(both.core_items.value, vec![3089, 4645, 3020]);
        assert_eq!(pick(7, 7), stats);
    }

    /// Another build or role is shown: the previous import says nothing of it.
    #[test]
    fn a_rune_page_is_chosen_without_touching_the_items() {
        let page = |style: u32| Rated {
            value: RunePage {
                primary_style_id: style,
                sub_style_id: 8300,
                shard_ids: vec![5008, 5008, 5011],
                perk_ids: vec![style + 1],
            },
            games: 10,
            win_rate: 0.5,
        };
        let mut stats = stats_for(103, Role::Mid);
        stats.runes = page(8000);
        stats.rune_variants = vec![page(8000), page(8100), page(8200), page(8400)];
        let pick = |n| {
            chosen(
                &stats,
                BuildChoice {
                    runes: 0,
                    core: 0,
                    page: n,
                },
            )
        };
        assert_eq!(pick(0).runes, page(8000));
        assert_eq!(pick(1).runes, page(8100));
        assert_eq!(pick(2).runes, page(8200));
        assert_eq!(pick(3).runes, page(8000), "three pages at most");
        assert_eq!(pick(1).core_items, stats.core_items);
    }

    #[tokio::test(start_paused = true)]
    async fn another_variant_or_role_forgets_the_shown_import() {
        let h = H::new(false);
        *h.stats.variants.lock().unwrap() = true;
        h.connect().await;
        h.session(103, true).await;
        settle().await;
        h.command(Command::ImportNow).await;
        settle().await;
        assert!(h.now().last_import.is_some());
        h.command(Command::ChooseBuild(BuildChoice::default()))
            .await;
        settle().await;
        assert!(h.now().last_import.is_some(), "same build");
        h.command(Command::ChooseBuild(BuildChoice {
            runes: 1,
            core: 0,
            page: 0,
        }))
        .await;
        settle().await;
        assert_eq!(h.now().last_import, None);
        h.command(Command::ImportNow).await;
        settle().await;
        assert!(h.now().last_import.is_some());
        h.command(Command::SetRole(Role::Jungle)).await;
        settle().await;
        assert_eq!(h.now().last_import, None);
    }

    #[tokio::test(start_paused = true)]
    async fn a_chosen_variant_is_shown_and_imported_only_on_demand() {
        let h = H::new(false);
        *h.stats.variants.lock().unwrap() = true;
        h.connect().await;
        h.session(103, true).await;
        settle().await;
        h.command(Command::ChooseBuild(BuildChoice {
            runes: 1,
            core: 0,
            page: 0,
        }))
        .await;
        settle().await;
        assert_eq!(
            h.now().build_choice,
            BuildChoice {
                runes: 1,
                core: 0,
                page: 0,
            }
        );
        assert!(h.rec.imports().is_empty(), "choosing imports nothing");
        let shown = h.now().imported_build.expect("chosen for the overlay");
        assert_eq!(shown.core_items.value, vec![3089, 4645, 3020]);
        h.command(Command::ImportNow).await;
        settle().await;
        let got = h.rec.builds.lock().unwrap().clone();
        assert_eq!(got, vec![(8128, vec![3089, 4645, 3020])]);
        // Another champion starts from the recommended build again.
        h.session(61, true).await;
        settle().await;
        assert_eq!(h.now().build_choice, BuildChoice::default());
    }

    #[test]
    fn the_item_suite_is_chosen_without_touching_the_runes() {
        let suite = |value: Vec<u32>| Rated {
            value,
            games: 10,
            win_rate: 0.5,
        };
        let mut stats = stats_for(103, Role::Mid);
        stats.builds = Vec::new();
        stats.core_items = suite(vec![1, 2, 3]);
        stats.core_variants = vec![suite(vec![4, 5, 6]), suite(vec![3, 2, 1])];
        let pick = |core| {
            chosen(
                &stats,
                BuildChoice {
                    runes: 0,
                    core,
                    page: 0,
                },
            )
        };
        assert_eq!(pick(0).core_items.value, vec![1, 2, 3]);
        assert_eq!(pick(2).core_items.value, vec![4, 5, 6]);
        assert_eq!(pick(9).core_items.value, vec![1, 2, 3]);
        assert_eq!(pick(2).runes, stats.runes, "items only");
    }

    #[tokio::test(start_paused = true)]
    async fn the_draft_follows_the_session_and_leaves_with_it() {
        let h = H::new(false);
        h.connect().await;
        h.session(103, false).await;
        sleep_ms(100).await;
        let draft = h.now().draft.expect("draft during champ select");
        assert_eq!(draft.allies[0].champion_id, 103);
        h.send(LcuEvent::Session(None)).await;
        sleep_ms(100).await;
        assert_eq!(h.now().draft, None);
    }

    fn session(champion: u32, locked: bool) -> Value {
        session_in_game(77, champion, locked)
    }

    fn session_in_game(game_id: u64, champion: u32, locked: bool) -> Value {
        json!({
            "gameId": game_id,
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

    /// Champion 103 locked in mid; `theirs` = (champion, locked) in front.
    fn session_with_enemy(theirs: (u32, bool)) -> Value {
        let mut s = session(103, true);
        s["theirTeam"] = json!([{"cellId": 5, "championId": theirs.0}]);
        s["actions"] = json!([[
            {"type": "pick", "actorCellId": 0, "completed": true},
            {"type": "pick", "actorCellId": 5, "completed": theirs.1}
        ]]);
        s
    }

    #[tokio::test(start_paused = true)]
    async fn the_lane_matchup_is_taken_once_locked_when_asked() {
        for asked in [false, true] {
            let h = H::new(true);
            h.settings.write().unwrap().always_matchup = asked;
            h.connect().await;
            h.send(LcuEvent::Session(Some(session_with_enemy((238, false)))))
                .await;
            settle().await;
            assert!(h.stats.versus.lock().unwrap().is_empty(), "only hovered");
            h.send(LcuEvent::Session(Some(session_with_enemy((238, true)))))
                .await;
            settle().await;
            let calls = h.stats.versus.lock().unwrap().clone();
            let stats = h.now().stats.unwrap();
            if asked {
                assert_eq!(calls, [vec![238]]);
                assert_eq!(stats.versus.map(|v| v.champion_id), Some(238));
                assert_eq!(stats.start_items.value, [1054]);
                // Imported for the champion first, then for the matchup.
                assert_eq!(h.rec.imports().len(), 2);
                // Nothing new in the session: not asked again.
                h.send(LcuEvent::Session(Some(session_with_enemy((238, true)))))
                    .await;
                settle().await;
                assert_eq!(h.stats.versus.lock().unwrap().len(), 1);
                // The enemy swapped: back to the usual build.
                h.send(LcuEvent::Session(Some(session_with_enemy((99, true)))))
                    .await;
                settle().await;
                assert_eq!(h.now().stats.unwrap().versus, None);
                assert_eq!(h.rec.imports().len(), 3);
            } else {
                assert!(calls.is_empty());
                assert_eq!(stats.versus, None);
                assert_eq!(h.rec.imports().len(), 1);
            }
        }
    }

    #[test]
    fn the_usual_suites_follow_the_one_against_the_opponent() {
        let suite = |value: [u32; 3], games| Rated {
            value: value.to_vec(),
            games,
            win_rate: 0.5,
        };
        let mut duel = stats_for(103, Role::Mid);
        duel.core_items.value = vec![1, 2, 3];
        duel.core_variants = vec![suite([4, 5, 6], 40), suite([1, 2, 3], 30)];
        let usual = [
            suite([4, 5, 6], 900),
            suite([3, 1, 2], 500), // the same suite, bought in another order
            suite([7, 8, 9], 100),
        ];
        let shown = with_usual_suites(duel.clone(), &usual).core_variants;
        let expected = [
            suite([1, 2, 3], 30),
            suite([4, 5, 6], 900),
            suite([7, 8, 9], 100),
        ];
        assert_eq!(shown, expected);
        // An old server may not say how often it was played.
        duel.core_variants.clear();
        let shown = with_usual_suites(duel, &[]).core_variants;
        assert_eq!((shown.len(), shown[0].games), (1, 0));
    }

    #[tokio::test(start_paused = true)]
    async fn the_opponent_named_by_the_player_gives_the_build() {
        for auto_import in [false, true] {
            let h = H::new(auto_import);
            h.connect().await;
            let mut session = session_with_enemy((238, true));
            session["theirTeam"] = json!([
                {"cellId": 5, "championId": 238}, {"cellId": 6, "championId": 245},
                {"cellId": 7, "championId": 99}, {"cellId": 8, "championId": 666}
            ]);
            h.send(LcuEvent::Session(Some(session))).await;
            settle().await;
            let before = h.rec.imports().len();
            assert!(h.stats.versus.lock().unwrap().is_empty());

            // Not an enemy: ignored.
            h.command(Command::SetOpponent(1)).await;
            settle().await;
            assert_eq!(h.now().opponent, None);

            h.command(Command::SetOpponent(245)).await;
            settle().await;
            let now = h.now();
            let shown = now.stats.unwrap();
            assert_eq!(now.opponent, Some(245));
            assert_eq!(shown.versus.map(|v| v.champion_id), Some(245));
            assert_eq!(shown.start_items.value, [1055]);
            let suites: Vec<_> = shown.core_variants.iter().map(|v| &v.value[..]).collect();
            assert_eq!(suites, [[3157].as_slice(), &[6655]]);
            // Written again only by the automatic import; else to import.
            assert_eq!(h.rec.imports().len(), before + usize::from(auto_import));
            assert_eq!(now.last_import.is_some(), auto_import);

            // Too few games against this one: the usual build, his name kept.
            h.command(Command::SetOpponent(99)).await;
            settle().await;
            assert_eq!(h.now().opponent, Some(99));
            assert_eq!(h.now().stats.unwrap().versus, None);

            // Server unreachable: what is shown stays, the pick is dropped.
            h.command(Command::SetOpponent(666)).await;
            settle().await;
            assert_eq!(h.now().opponent, None);
            assert!(h.now().stats.is_some());

            // The role changes: still against him. Forgotten with champ select.
            h.command(Command::SetOpponent(245)).await;
            settle().await;
            h.command(Command::SetRole(Role::Top)).await;
            settle().await;
            let stats = h.now().stats.unwrap();
            assert_eq!(stats.role, Role::Top);
            assert_eq!(stats.versus.map(|v| v.champion_id), Some(245));
            h.send(LcuEvent::Session(None)).await;
            settle().await;
            assert_eq!(h.now().opponent, None);
        }
    }

    #[test]
    fn a_chroma_shows_its_skin_and_nothing_is_shown_while_reading() {
        let known = Chromas::Known([(103_008, 103_004)].into());
        assert_eq!(known.number(103_008), Some(4));
        assert_eq!(known.number(103_014), Some(14));
        assert_eq!(Chromas::Reading.number(103_014), None);
        assert_eq!(Chromas::Failed.number(103_014), Some(14));
        let base = Chromas::Known([(103_052, 103_000)].into());
        assert_eq!(base.number(103_052), None, "chroma of the default look");
    }

    /// The fake client refuses the read of the chromas: the skin still shows,
    /// follows each change, and changes neither the build nor the import.
    #[tokio::test]
    async fn the_selected_skin_follows_the_player() {
        let h = H::new(false);
        h.connect().await;
        let mut state = h.state.clone();
        for (skin, shown) in [(103_014, Some(14)), (103_027, Some(27)), (103_000, None)] {
            let mut s = session(103, true);
            s["myTeam"][0]["selectedSkinId"] = json!(skin);
            h.send(LcuEvent::Session(Some(s))).await;
            let seen = |a: &AppState| a.draft.as_ref().is_some_and(|d| d.my_skin == shown);
            tokio::time::timeout(Duration::from_secs(5), state.wait_for(seen))
                .await
                .unwrap()
                .unwrap();
        }
        sleep_ms(500).await;
        assert_eq!(h.stats.calls().len(), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn hovered_champions_can_be_hidden() {
        for hide in [false, true] {
            let h = H::new(false);
            h.settings.write().unwrap().hide_hovers = hide;
            h.connect().await;
            h.send(LcuEvent::Session(Some(session_with_enemy((238, false)))))
                .await;
            settle().await;
            let draft = h.now().draft.unwrap();
            assert_eq!(draft.enemies[0].champion_id, if hide { 0 } else { 238 });
            assert_eq!(draft.enemies[0].hovering, !hide);
            assert_eq!(draft.allies[0].champion_id, 103, "mine stays");
        }
    }

    async fn sleep_ms(ms: u64) {
        tokio::time::sleep(Duration::from_millis(ms)).await;
    }

    /// Long enough for debounce + fetch + import with default fakes.
    async fn settle() {
        sleep_ms(2_000).await;
    }

    fn aram_session(champion: u32) -> Value {
        json!({
            "gameId": 88,
            "localPlayerCellId": 0,
            "benchEnabled": true,
            "allowRerolling": true,
            "myTeam": [{"cellId": 0, "championId": champion, "championPickIntent": 0, "assignedPosition": ""}],
            "actions": []
        })
    }

    impl H {
        /// An assigned champion on Summoner's Rift (one-for-all, random
        /// URF...): the queue says so, whatever the session looks like.
        async fn assigned(&self, champion: u32) {
            self.send(LcuEvent::Gameflow {
                phase: GameflowPhase::ChampSelect,
                queue_id: Some(900),
            })
            .await;
            self.send(LcuEvent::Session(Some(aram_session(champion))))
                .await;
        }
    }

    #[tokio::test(start_paused = true)]
    async fn aram_assignment_imports_once_after_two_stable_seconds() {
        let h = H::new(true);
        h.connect().await;
        h.assigned(103).await;
        sleep_ms(1_900).await;
        assert!(h.rec.imports().is_empty(), "not stable for 2 s yet");
        // Counter-only session updates must not restart the wait.
        h.assigned(103).await;
        sleep_ms(300).await;
        assert_eq!(h.rec.imports().len(), 1);
        for _ in 0..3 {
            h.assigned(103).await;
        }
        sleep_ms(3_500).await;
        assert_eq!(h.rec.imports(), vec![(103, Role::Mid, "Ahri".into())]);
        assert_eq!(h.stats.calls().len(), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn aram_reroll_restarts_the_wait_and_reimports_even_a_champion_seen_before() {
        let h = H::new(true);
        h.connect().await;
        h.assigned(103).await;
        sleep_ms(3_500).await;
        assert_eq!(h.rec.imports().len(), 1);
        // Reroll to another champion: nothing before 2 s, then one import.
        h.assigned(61).await;
        sleep_ms(1_500).await;
        assert_eq!(h.rec.imports().len(), 1);
        sleep_ms(3_500).await;
        assert_eq!(h.rec.imports().len(), 2);
        // Swap back to the first champion: imported again.
        h.assigned(103).await;
        sleep_ms(3_500).await;
        let names: Vec<_> = h.rec.imports().into_iter().map(|i| i.2).collect();
        assert_eq!(names, ["Ahri", "Orianna", "Ahri"]);
    }

    #[tokio::test(start_paused = true)]
    async fn aram_swap_inside_the_wait_never_imports_the_old_champion() {
        let h = H::new(true);
        h.connect().await;
        h.assigned(103).await;
        sleep_ms(1_500).await;
        h.assigned(61).await;
        sleep_ms(3_500).await;
        assert_eq!(h.rec.imports(), vec![(61, Role::Mid, "Orianna".into())]);
    }

    #[tokio::test(start_paused = true)]
    async fn draft_hover_never_imports_even_after_a_long_time() {
        let h = H::new(true);
        h.connect().await;
        h.session(103, false).await;
        sleep_ms(10_000).await;
        assert!(h.rec.imports().is_empty());
        assert_eq!(h.stats.calls().len(), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn aram_assignment_is_dropped_when_champ_select_ends() {
        let h = H::new(true);
        h.connect().await;
        h.assigned(103).await;
        sleep_ms(1_000).await;
        h.send(LcuEvent::Session(None)).await;
        sleep_ms(3_000).await;
        assert!(
            h.rec.imports().is_empty(),
            "pending lock timer was cancelled"
        );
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
    async fn import_parts_come_from_the_settings() {
        let h = H::new(true);
        h.settings.write().unwrap().import_items = false;
        h.connect().await;
        h.session(103, true).await;
        settle().await;
        let got = h.rec.parts.lock().unwrap().clone();
        assert_eq!(
            got,
            vec![ImportParts {
                runes: true,
                spells: true,
                items: false,
                language: hpl_shared::Language::Fr,
            }]
        );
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
        assert_eq!(last.result.items, PartResult::Ok);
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
    async fn an_unreachable_server_falls_back_to_the_last_known_build_and_retries() {
        let h = H::new(false);
        h.connect().await;
        h.session(103, true).await;
        settle().await;
        assert!(!h.now().stats_cached);
        h.send(LcuEvent::Session(None)).await;
        h.stats
            .errors
            .lock()
            .unwrap()
            .insert(103, StatsErrorKind::Unreachable);
        h.session(103, true).await;
        settle().await;
        let s = h.now();
        assert_eq!(s.stats.as_ref().unwrap().champion_id, 103);
        assert!(s.stats_cached, "said to be the last known build");
        assert_eq!(s.stats_error, None);
        // The known build can be imported while the server is away.
        h.command(Command::ImportNow).await;
        settle().await;
        assert_eq!(h.rec.imports().len(), 1);
        // The server comes back: the retry replaces the cached build.
        h.stats.errors.lock().unwrap().clear();
        sleep_ms(20_000).await;
        assert!(!h.now().stats_cached);
    }

    /// Le build de 103 est mis de côté, puis une nouvelle sélection attend le
    /// serveur, qui répondra après `delay`.
    async fn known_then_slow(delay: Duration) -> H {
        let h = H::new(false);
        h.connect().await;
        h.session(103, true).await;
        settle().await;
        h.send(LcuEvent::Session(None)).await;
        h.settings.write().unwrap().auto_import = true;
        h.stats.delays.lock().unwrap().insert(103, delay);
        h
    }

    #[tokio::test(start_paused = true)]
    async fn an_answer_within_two_seconds_never_shows_the_kept_build() {
        let h = known_then_slow(Duration::from_millis(1_500)).await;
        h.session(103, true).await;
        sleep_ms(1_700).await;
        assert!(h.now().stats.is_none(), "still waiting");
        sleep_ms(2_000).await;
        assert!(h.now().stats.is_some());
        assert!(!h.now().stats_cached);
        assert_eq!(h.rec.imports().len(), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn a_slow_server_shows_the_kept_build_without_importing_it() {
        let h = known_then_slow(Duration::from_secs(8)).await;
        h.session(103, true).await;
        sleep_ms(3_000).await;
        let s = h.now();
        assert_eq!(s.stats.as_ref().unwrap().champion_id, 103);
        assert!(s.stats_cached && s.loading, "shown as kept, still waiting");
        h.command(Command::ImportNow).await;
        sleep_ms(1_000).await;
        assert!(h.rec.imports().is_empty(), "nothing before the server");
        sleep_ms(8_000).await;
        let s = h.now();
        assert!(!s.stats_cached && !s.loading);
        assert_eq!(h.rec.imports().len(), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn the_kept_build_is_imported_once_the_server_has_failed() {
        let h = known_then_slow(Duration::from_secs(8)).await;
        h.stats
            .errors
            .lock()
            .unwrap()
            .insert(103, StatsErrorKind::Unreachable);
        h.session(103, true).await;
        sleep_ms(5_000).await;
        assert!(h.now().stats_cached && h.now().loading);
        assert!(h.rec.imports().is_empty());
        sleep_ms(4_000).await;
        assert!(h.now().stats_cached && !h.now().loading);
        assert_eq!(h.rec.imports().len(), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn a_late_refusal_takes_the_kept_build_away() {
        let h = known_then_slow(Duration::from_secs(8)).await;
        h.stats
            .errors
            .lock()
            .unwrap()
            .insert(103, StatsErrorKind::Unauthorized);
        h.session(103, true).await;
        sleep_ms(12_000).await;
        assert!(h.now().stats.is_none());
        assert!(!h.now().stats_cached);
        assert!(h.rec.imports().is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn another_champion_never_gets_the_kept_build() {
        // Changed before the two seconds, then after.
        for before in [1_000, 3_000] {
            let h = known_then_slow(Duration::from_secs(20)).await;
            h.stats
                .delays
                .lock()
                .unwrap()
                .insert(61, Duration::from_secs(20));
            h.session(103, true).await;
            sleep_ms(before).await;
            h.session(61, true).await;
            sleep_ms(50).await;
            assert!(h.now().stats.is_none());
            sleep_ms(5_000).await;
            assert!(h.now().stats.is_none(), "nothing kept for 61");
            assert!(!h.now().stats_cached);
            assert!(h.rec.imports().is_empty());
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_refusal_is_never_hidden_by_the_cache() {
        let h = H::new(false);
        h.connect().await;
        h.session(103, true).await;
        settle().await;
        h.send(LcuEvent::Session(None)).await;
        h.stats
            .errors
            .lock()
            .unwrap()
            .insert(103, StatsErrorKind::Unauthorized);
        h.session(103, true).await;
        settle().await;
        assert!(h.now().stats.is_none());
        assert_eq!(h.now().stats_error, Some(StatsErrorKind::Unauthorized));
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

    /// A slow import ends after the champion changed: its result belongs to
    /// the previous one and is not shown.
    #[tokio::test(start_paused = true)]
    async fn a_late_import_result_is_not_shown_for_the_next_champion() {
        let h = H::new(true);
        h.rec.delay_ms.store(2_000, Ordering::SeqCst);
        h.connect().await;
        h.session(103, true).await;
        tokio::time::sleep(Duration::from_millis(1_000)).await;
        assert_eq!(h.rec.imports().len(), 1);
        h.session(222, false).await;
        tokio::time::sleep(Duration::from_millis(3_000)).await;
        assert_eq!(h.now().last_import, None);
    }

    /// Without automatic import, the build written before the opponent was
    /// named is not said to be the one now shown.
    #[tokio::test(start_paused = true)]
    async fn a_late_import_result_is_not_shown_for_another_opponent() {
        let h = H::new(false);
        h.connect().await;
        h.send(LcuEvent::Session(Some(session_with_enemy((238, true)))))
            .await;
        settle().await;
        h.rec.delay_ms.store(2_000, Ordering::SeqCst);
        h.command(Command::ImportNow).await;
        h.command(Command::SetOpponent(238)).await;
        tokio::time::sleep(Duration::from_millis(3_000)).await;
        let now = h.now();
        assert_eq!(now.stats.unwrap().versus.map(|v| v.champion_id), Some(238));
        assert_eq!(now.last_import, None);
        // Imported by hand: now it is.
        h.command(Command::ImportNow).await;
        tokio::time::sleep(Duration::from_millis(3_000)).await;
        assert!(h.now().last_import.is_some());
    }

    /// Names not loaded yet: nothing made of a raw id is written in the client.
    #[tokio::test(start_paused = true)]
    async fn an_import_without_names_puts_no_raw_id_in_the_client() {
        let h = H::with_data(true, StaticData::default());
        h.connect().await;
        h.session(103, true).await;
        tokio::time::sleep(Duration::from_millis(1_000)).await;
        assert_eq!(h.rec.imports()[0].2, "");
    }

    fn fail(h: &H, outcomes: &[(bool, bool, bool)]) {
        h.rec.failures.lock().unwrap().extend(outcomes);
    }

    const ITEMS: (bool, bool, bool) = (false, false, true);
    const ALL_PARTS: (bool, bool, bool) = (true, true, true);

    fn asked(h: &H) -> Vec<(bool, bool, bool)> {
        let parts = h.rec.parts.lock().unwrap();
        parts.iter().map(|p| (p.runes, p.spells, p.items)).collect()
    }

    /// Locked champion whose first import fails on `outcome`, 100 ms after it.
    async fn after_a_failure(h: &H, outcome: (bool, bool, bool)) {
        fail(h, &[outcome]);
        h.connect().await;
        h.session(103, true).await;
        sleep_ms(500).await;
        assert_eq!(h.rec.imports().len(), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn a_failed_import_is_retried_once_two_seconds_later_for_the_failed_part_only() {
        let h = H::new(true);
        after_a_failure(&h, ITEMS).await;
        sleep_ms(1_700).await;
        assert_eq!(h.rec.imports().len(), 1, "not before two seconds");
        settle().await;
        assert_eq!(asked(&h), vec![(true, true, true), (false, false, true)]);
        let last = h.now().last_import.unwrap().result;
        assert_eq!(
            (last.runes, last.spells, last.items),
            (PartResult::Ok, PartResult::Ok, PartResult::Ok)
        );
    }

    #[tokio::test(start_paused = true)]
    async fn there_are_never_more_than_two_automatic_attempts() {
        let h = H::new(true);
        fail(&h, &[ALL_PARTS; 5]);
        h.connect().await;
        h.session(103, true).await;
        sleep_ms(20_000).await;
        h.session(103, true).await;
        sleep_ms(20_000).await;
        assert_eq!(h.rec.imports().len(), 2);
        assert_eq!(h.now().last_import.unwrap().result.items, PartResult::Error);
    }

    #[tokio::test(start_paused = true)]
    async fn a_champion_changed_in_between_is_not_retried() {
        let h = H::new(true);
        after_a_failure(&h, ITEMS).await;
        h.session(61, true).await;
        sleep_ms(20_000).await;
        let champions: Vec<u32> = h.rec.imports().iter().map(|i| i.0).collect();
        assert_eq!(champions, vec![103, 61]);
        assert_eq!(asked(&h)[1], (true, true, true));
    }

    #[tokio::test(start_paused = true)]
    async fn nothing_is_written_once_champ_select_is_over() {
        for end in [LcuEvent::Session(None), LcuEvent::Disconnected] {
            let h = H::new(true);
            after_a_failure(&h, ITEMS).await;
            h.send(end).await;
            sleep_ms(20_000).await;
            assert_eq!(h.rec.imports().len(), 1);
        }
        // Ended while the failing import was still running.
        let h = H::new(true);
        h.rec.delay_ms.store(2_000, Ordering::SeqCst);
        after_a_failure(&h, ITEMS).await;
        h.send(LcuEvent::Session(None)).await;
        sleep_ms(20_000).await;
        assert_eq!(h.rec.imports().len(), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn a_queued_manual_import_goes_first_and_no_retry_follows() {
        let h = H::new(true);
        h.rec.delay_ms.store(2_000, Ordering::SeqCst);
        after_a_failure(&h, ITEMS).await;
        h.command(Command::ImportNow).await;
        sleep_ms(20_000).await;
        assert_eq!(asked(&h), vec![(true, true, true); 2]);
    }

    #[tokio::test(start_paused = true)]
    async fn a_manual_import_during_the_wait_replaces_the_retry() {
        let h = H::new(true);
        after_a_failure(&h, ITEMS).await;
        fail(&h, &[ITEMS]);
        h.command(Command::ImportNow).await;
        sleep_ms(20_000).await;
        assert_eq!(asked(&h), vec![(true, true, true); 2], "nor is it retried");
    }

    #[tokio::test(start_paused = true)]
    async fn another_variant_or_auto_import_off_cancels_the_retry() {
        let h = H::new(true);
        *h.stats.variants.lock().unwrap() = true;
        after_a_failure(&h, ITEMS).await;
        h.command(Command::ChooseBuild(BuildChoice {
            runes: 1,
            core: 0,
            page: 0,
        }))
        .await;
        sleep_ms(20_000).await;
        assert_eq!(h.rec.imports().len(), 1);

        let h = H::new(true);
        after_a_failure(&h, ITEMS).await;
        h.settings.write().unwrap().auto_import = false;
        sleep_ms(20_000).await;
        assert_eq!(h.rec.imports().len(), 1);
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
    async fn gameflow_phase_and_queue_follow_events_in_order_and_reset_on_disconnect() {
        let h = H::new(true);
        h.connect().await;
        sleep_ms(10).await;
        assert_eq!(h.now().phase, GameflowPhase::Idle);
        let phases = [
            (GameflowPhase::Lobby, Some(450)),
            (GameflowPhase::Matchmaking, Some(450)),
            (GameflowPhase::ReadyCheck, Some(450)),
            (GameflowPhase::ChampSelect, Some(450)),
            (GameflowPhase::Other("GameStart".into()), Some(450)),
            (GameflowPhase::InProgress, Some(450)),
            (GameflowPhase::EndOfGame, Some(450)),
            (GameflowPhase::Idle, None),
        ];
        for (phase, queue_id) in phases {
            h.send(LcuEvent::Gameflow {
                phase: phase.clone(),
                queue_id,
            })
            .await;
            sleep_ms(10).await;
            let s = h.now();
            assert_eq!((s.phase, s.queue_id), (phase, queue_id));
        }
        h.send(LcuEvent::Gameflow {
            phase: GameflowPhase::Lobby,
            queue_id: Some(420),
        })
        .await;
        h.send(LcuEvent::Disconnected).await;
        sleep_ms(10).await;
        let s = h.now();
        assert_eq!((s.phase, s.queue_id), (GameflowPhase::Idle, None));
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

    #[tokio::test(start_paused = true)]
    async fn refresh_refetches_after_settings_fix() {
        let h = H::new(true);
        h.stats
            .errors
            .lock()
            .unwrap()
            .insert(103, StatsErrorKind::Unauthorized);
        h.connect().await;
        h.session(103, true).await;
        settle().await;
        assert_eq!(h.now().stats_error, Some(StatsErrorKind::Unauthorized));
        sleep_ms(120_000).await;
        assert_eq!(h.stats.calls().len(), 1, "unauthorized is not retried");

        // The user fixes the key in Réglages: the app sends Refresh.
        h.stats.errors.lock().unwrap().clear();
        h.command(Command::Refresh).await;
        sleep_ms(10).await;
        let s = h.now();
        assert!(s.loading, "refresh shows loading");
        assert_eq!(s.stats_error, None);
        settle().await;
        let s = h.now();
        assert_eq!(s.stats.unwrap().champion_id, 103);
        assert_eq!(s.stats_error, None);
        assert!(!s.loading);
        assert_eq!(h.stats.calls().len(), 2);
        assert_eq!(h.rec.imports(), vec![(103, Role::Mid, "Ahri".into())]);
    }

    #[tokio::test(start_paused = true)]
    async fn refresh_during_fetch_ignores_the_old_result() {
        let h = H::new(true);
        // The first fetch is slow and will fail; it is still in flight when
        // the Refresh arrives.
        h.stats
            .delays
            .lock()
            .unwrap()
            .insert(103, Duration::from_secs(3));
        h.stats
            .errors
            .lock()
            .unwrap()
            .insert(103, StatsErrorKind::Unauthorized);
        h.connect().await;
        h.session(103, true).await;
        sleep_ms(1_000).await; // the first fetch is in flight
        assert!(h.now().loading);
        assert_eq!(h.stats.calls().len(), 1);

        h.stats.delays.lock().unwrap().clear();
        h.stats.errors.lock().unwrap().clear();
        h.command(Command::Refresh).await;
        sleep_ms(500).await; // the second fetch is done, the first is not
        let s = h.now();
        assert_eq!(h.stats.calls().len(), 2);
        assert_eq!(s.stats.as_ref().map(|s| s.champion_id), Some(103));
        assert!(!s.loading);
        assert_eq!(h.rec.imports(), vec![(103, Role::Mid, "Ahri".into())]);

        // The old fetch ends (with an error): it must change nothing.
        sleep_ms(10_000).await;
        let s = h.now();
        assert_eq!(s.stats.as_ref().map(|s| s.champion_id), Some(103));
        assert_eq!(s.stats_error, None);
        assert!(!s.loading);
        assert_eq!(h.stats.calls().len(), 2, "no retry from the stale error");
        assert_eq!(h.rec.imports().len(), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn champion_swap_during_import_never_imports_in_parallel() {
        let h = H::new(true);
        h.rec.delay_ms.store(2_000, Ordering::SeqCst);
        h.connect().await;
        h.session(103, true).await;
        sleep_ms(1_000).await; // 103's import is running
        assert_eq!(h.rec.imports(), vec![(103, Role::Mid, "Ahri".into())]);

        h.session(61, true).await;
        sleep_ms(500).await; // 61's stats are loaded, the import still runs
        let s = h.now();
        assert_eq!(s.stats.as_ref().map(|s| s.champion_id), Some(61));
        assert_eq!(h.rec.imports().len(), 1, "61 waits for the running import");
        assert_eq!(h.rec.in_flight.load(Ordering::SeqCst), 1);

        sleep_ms(10_000).await;
        assert_eq!(
            h.rec.imports(),
            vec![
                (103, Role::Mid, "Ahri".into()),
                (61, Role::Mid, "Orianna".into())
            ]
        );
        assert_eq!(h.rec.max_in_flight.load(Ordering::SeqCst), 1);
        assert!(h.now().last_import.is_some());
    }

    #[tokio::test(start_paused = true)]
    async fn refresh_without_selection_is_a_noop() {
        let h = H::new(true);
        h.connect().await;
        h.command(Command::Refresh).await;
        settle().await;
        assert!(h.stats.calls().is_empty());
        assert!(!h.now().loading);
    }

    #[tokio::test(start_paused = true)]
    async fn unreachable_is_retried_until_server_recovers() {
        let h = H::new(true);
        h.stats
            .errors
            .lock()
            .unwrap()
            .insert(103, StatsErrorKind::Unreachable);
        h.connect().await;
        h.session(103, true).await;
        settle().await;
        assert_eq!(h.now().stats_error, Some(StatsErrorKind::Unreachable));
        assert_eq!(h.stats.calls().len(), 1);

        // Server comes back; no LCU event at all.
        h.stats.errors.lock().unwrap().clear();
        sleep_ms(5_000).await;
        let s = h.now();
        assert_eq!(s.stats.unwrap().champion_id, 103);
        assert_eq!(s.stats_error, None);
        assert_eq!(h.stats.calls().len(), 2);
        assert_eq!(h.rec.imports(), vec![(103, Role::Mid, "Ahri".into())]);
        sleep_ms(300_000).await;
        assert_eq!(h.stats.calls().len(), 2, "no retry after success");
    }

    #[tokio::test(start_paused = true)]
    async fn server_errors_retry_with_backoff() {
        let h = H::new(false);
        h.stats
            .errors
            .lock()
            .unwrap()
            .insert(103, StatsErrorKind::Server);
        h.connect().await;
        h.session(103, false).await;
        // First fetch at 0.35 s (fails at 0.4 s); then each retry fires 5, 15,
        // 30, 60, 60 s after the previous failure (each fetch takes 50 ms).
        let checkpoints = [
            (1_000, 1),
            (5_000, 1),
            (6_000, 2),
            (20_000, 2),
            (21_000, 3),
            (50_000, 3),
            (51_000, 4),
            (110_000, 4),
            (111_000, 5),
            (170_000, 5),
            (171_000, 6),
        ];
        let mut now = 0;
        for (at, calls) in checkpoints {
            sleep_ms(at - now).await;
            now = at;
            assert_eq!(h.stats.calls().len(), calls, "at {at} ms");
        }
        assert_eq!(h.now().stats_error, Some(StatsErrorKind::Server));

        // Changing champion stops retrying the old target.
        h.stats.errors.lock().unwrap().clear();
        h.session(61, false).await;
        settle().await;
        assert_eq!(h.now().stats.unwrap().champion_id, 61);
        let calls = h.stats.calls().len();
        sleep_ms(300_000).await;
        assert_eq!(h.stats.calls().len(), calls);
    }

    #[tokio::test(start_paused = true)]
    async fn no_data_is_not_retried() {
        let h = H::new(true);
        h.stats
            .errors
            .lock()
            .unwrap()
            .insert(103, StatsErrorKind::NoData);
        h.connect().await;
        h.session(103, false).await;
        sleep_ms(300_000).await;
        // Emerald and above, then every rank: nothing more.
        assert_eq!(h.stats.calls().len(), 2);
    }

    #[tokio::test(start_paused = true)]
    async fn import_now_in_error_state_refetches() {
        let h = H::new(false);
        h.stats
            .errors
            .lock()
            .unwrap()
            .insert(103, StatsErrorKind::Unauthorized);
        h.connect().await;
        h.session(103, true).await;
        settle().await;
        assert_eq!(h.now().stats_error, Some(StatsErrorKind::Unauthorized));
        h.stats.errors.lock().unwrap().clear();
        h.command(Command::ImportNow).await;
        settle().await;
        let s = h.now();
        assert_eq!(s.stats.unwrap().champion_id, 103);
        assert_eq!(h.stats.calls().len(), 2);
        // The refetch only loads stats; importing stays a separate click.
        assert!(h.rec.imports().is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn last_import_cleared_when_champion_changes() {
        let h = H::new(false);
        h.connect().await;
        h.session(103, true).await;
        settle().await;
        h.command(Command::ImportNow).await;
        settle().await;
        assert!(h.now().last_import.is_some());
        h.session(103, true).await; // same champion: kept
        sleep_ms(10).await;
        assert!(h.now().last_import.is_some());

        // Trade: now on Orianna, the Ahri import result must not be shown.
        h.session(61, true).await;
        sleep_ms(10).await;
        assert!(h.now().last_import.is_none());
        settle().await;
        assert!(h.now().last_import.is_none());
    }

    #[tokio::test(start_paused = true)]
    async fn imported_keys_reset_after_champ_select_ends() {
        let h = H::new(true);
        h.connect().await;
        // Custom games report gameId 0 for every champ select.
        h.send(LcuEvent::Session(Some(session_in_game(0, 103, true))))
            .await;
        settle().await;
        assert_eq!(h.rec.imports().len(), 1);
        h.send(LcuEvent::Session(None)).await;
        sleep_ms(10).await;
        h.send(LcuEvent::Session(Some(session_in_game(0, 103, true))))
            .await;
        settle().await;
        assert_eq!(h.rec.imports().len(), 2, "next champ select imports again");
    }

    /// Whatever my rank and the setting, which only serve the other screens.
    #[tokio::test(start_paused = true)]
    async fn builds_come_from_emerald_and_above_and_import_once() {
        for (setting, own) in [
            (None, Some(Tier::Bronze)),
            (Some(Bracket::Emerald), Some(Tier::Gold)),
            (None, None),
        ] {
            let h = H::ranked(setting, own);
            // The rank arrives once the build is there: nothing is asked again.
            h.rank.delay_ms.store(3_000, Ordering::SeqCst);
            h.connect().await;
            h.session(103, true).await;
            sleep_ms(600).await;
            assert_eq!(h.stats.brackets(), vec![BUILDS], "{own:?}");
            settle().await;
            settle().await;
            assert_eq!(h.stats.brackets().len(), 1, "{own:?}");
            assert_eq!(h.rec.imports().len(), 1, "{own:?}");
        }
    }

    #[tokio::test(start_paused = true)]
    async fn auto_bracket_follows_own_solo_tier() {
        for (own, want) in [
            (Some(Tier::Bronze), range(Bracket::All, Tier::Silver)),
            (Some(Tier::Gold), range(Bracket::Gold, Tier::Platinum)),
            (Some(Tier::Diamond), up(Bracket::Diamond)),
            (Some(Tier::Challenger), up(Bracket::Master)),
            (None, up(Bracket::All)),
        ] {
            let h = H::ranked(None, own);
            h.connect().await;
            settle().await;
            assert_eq!(h.now().bracket, want.min, "{own:?}");
            assert_eq!(h.now().bracket_max, want.max, "{own:?}");
            assert!(h.rank.calls.load(Ordering::SeqCst) >= 1);
        }
    }

    #[tokio::test(start_paused = true)]
    async fn fixed_bracket_ignores_own_tier() {
        let h = H::ranked(Some(Bracket::Emerald), Some(Tier::Iron));
        h.connect().await;
        sleep_ms(1).await;
        assert_eq!(h.now().bracket, Bracket::Emerald);
        assert_eq!(h.now().bracket_max, None, "explicit choice: X and above");
        h.settings.write().unwrap().stats_bracket = Some(Bracket::All);
        h.command(Command::Refresh).await;
        settle().await;
        assert_eq!(h.now().bracket, Bracket::All);
    }

    #[tokio::test(start_paused = true)]
    async fn failed_own_tier_read_keeps_the_known_tier() {
        let h = H::ranked(None, Some(Tier::Gold));
        h.connect().await;
        settle().await;
        // Next champ select: the rank read times out.
        h.rank.fail.store(true, Ordering::SeqCst);
        h.session(103, true).await;
        settle().await;
        assert_eq!(h.now().bracket, Bracket::Gold, "not reset to every rank");
        assert_eq!(h.now().bracket_max, Some(Tier::Platinum));
    }

    /// Every visible rank is reset: « Auto » keeps the tier from before, also
    /// after a restart.
    #[tokio::test(start_paused = true)]
    async fn auto_bracket_outlives_a_rank_reset() {
        let dir = std::env::temp_dir().join(format!("hpl-reset-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for tier in [Some(Tier::Gold), Some(Tier::Iron), None] {
            let h = H::with_cache(false, static_data(), Some(dir.join("builds.json")));
            *h.rank.tier.lock().unwrap() = tier;
            h.connect().await;
            settle().await;
            assert_eq!(h.now().bracket, Bracket::Gold, "{tier:?}");
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Trade and swap back: the client holds the other champion's page.
    #[tokio::test(start_paused = true)]
    async fn a_champion_or_role_taken_back_is_imported_again() {
        let h = H::new(true);
        h.connect().await;
        for champion in [103, 61, 103] {
            h.session(champion, true).await;
            sleep_ms(1000).await;
        }
        h.command(Command::SetRole(Role::Jungle)).await;
        sleep_ms(1000).await;
        h.command(Command::SetRole(Role::Mid)).await;
        sleep_ms(1000).await;
        let got: Vec<(u32, Role)> = h.rec.imports().iter().map(|i| (i.0, i.1)).collect();
        assert_eq!(
            got,
            vec![
                (103, Role::Mid),
                (61, Role::Mid),
                (103, Role::Mid),
                (103, Role::Jungle),
                (103, Role::Mid)
            ]
        );
    }

    /// « Importer » en attente ne part pas sur le champion suivant.
    #[tokio::test(start_paused = true)]
    async fn a_queued_import_is_dropped_with_its_champion() {
        let h = H::new(false);
        h.rec.delay_ms.store(3000, Ordering::SeqCst);
        h.connect().await;
        h.session(103, true).await;
        sleep_ms(1000).await;
        h.command(Command::ImportNow).await;
        sleep_ms(100).await;
        h.command(Command::ImportNow).await;
        sleep_ms(100).await;
        h.session(61, false).await;
        sleep_ms(8000).await;
        let got: Vec<u32> = h.rec.imports().iter().map(|i| i.0).collect();
        assert_eq!(got, vec![103]);
    }

    /// Un nouveau chargement du même build garde la variante choisie.
    #[tokio::test(start_paused = true)]
    async fn a_refetch_keeps_the_chosen_variant() {
        let h = H::new(false);
        *h.stats.variants.lock().unwrap() = true;
        h.connect().await;
        h.session(103, true).await;
        sleep_ms(1000).await;
        h.command(Command::ChooseBuild(BuildChoice {
            runes: 1,
            core: 0,
            page: 0,
        }))
        .await;
        sleep_ms(100).await;
        h.command(Command::Refresh).await;
        sleep_ms(1000).await;
        assert_eq!(
            h.now().build_choice,
            BuildChoice {
                runes: 1,
                core: 0,
                page: 0,
            }
        );
        // The variant is gone from the new answer: back to the usual build.
        *h.stats.variants.lock().unwrap() = false;
        h.command(Command::Refresh).await;
        sleep_ms(1000).await;
        assert_eq!(h.now().build_choice, BuildChoice::default());
    }

    fn bench_session() -> Value {
        json!({
            "gameId": 9, "localPlayerCellId": 0,
            "myTeam": [{"cellId": 0, "championId": 103, "assignedPosition": ""}],
            "actions": [], "benchEnabled": true
        })
    }

    async fn pick_in(h: &H, queue_id: Option<u32>) {
        h.connect().await;
        if queue_id.is_some() {
            h.send(LcuEvent::Gameflow {
                phase: GameflowPhase::ChampSelect,
                queue_id,
            })
            .await;
        }
        h.send(LcuEvent::Session(Some(bench_session()))).await;
        sleep_ms(5000).await;
    }

    /// The server collects nothing in ARAM nor Arena: nothing is asked, shown
    /// nor written, automatically or on demand.
    #[tokio::test(start_paused = true)]
    async fn aram_and_arena_neither_ask_nor_import() {
        for (queue_id, mode) in [
            (Some(450), OffRiftMode::Aram),
            (None, OffRiftMode::Aram),
            (Some(1700), OffRiftMode::Arena),
        ] {
            let h = H::new(true);
            pick_in(&h, queue_id).await;
            h.command(Command::ImportNow).await;
            sleep_ms(1000).await;
            assert!(h.rec.imports().is_empty() && h.stats.calls().is_empty());
            let state = h.now();
            assert!(!state.loading && state.stats.is_none() && state.stats_error.is_none());
            assert_eq!(state.off_rift.map(|o| o.mode), Some(mode));
        }
    }

    /// What the client says in champ select is my lane in the game: assigned,
    /// swapped with an ally, then chosen by hand.
    #[tokio::test(start_paused = true)]
    async fn the_lanes_of_champ_select_stay_for_the_game() {
        let team = |yone: &str, viktor: &str| {
            json!({"gameId": 9, "localPlayerCellId": 0, "actions": [], "myTeam": [
                {"cellId": 0, "championId": 777, "assignedPosition": yone},
                {"cellId": 1, "championId": 112, "assignedPosition": viktor},
            ]})
        };
        let phase = |phase| LcuEvent::Gameflow {
            phase,
            queue_id: Some(420),
        };
        let h = H::new(false);
        h.connect().await;
        h.send(LcuEvent::Session(Some(team("utility", "middle"))))
            .await;
        h.send(LcuEvent::Session(Some(team("middle", "utility"))))
            .await;
        h.send(LcuEvent::Session(None)).await;
        h.send(phase(GameflowPhase::InProgress)).await;
        h.send(LcuEvent::Disconnected).await;
        sleep_ms(100).await;
        let lanes = h.now().lanes;
        assert_eq!(lanes.mine(777), Some(Role::Mid));
        assert_eq!(lanes.mine(112), None);
        assert_eq!(lanes.draft[1].role, Some(Role::Support));
        // Changed by hand in game, forgotten afterwards.
        h.command(Command::SetLane(ChosenLane {
            game_id: 1,
            team_id: 100,
            champion_id: 777,
            role: Role::Top,
        }))
        .await;
        sleep_ms(10).await;
        assert_eq!(h.now().lanes.mine(777), Some(Role::Top));
        h.connect().await;
        h.send(phase(GameflowPhase::EndOfGame)).await;
        sleep_ms(100).await;
        assert_eq!(h.now().lanes, KnownLanes::default());
        // The role chosen in champ select wins over the assigned one.
        h.send(LcuEvent::Session(Some(team("utility", "middle"))))
            .await;
        h.command(Command::SetRole(Role::Mid)).await;
        sleep_ms(10).await;
        assert_eq!(h.now().lanes.mine(777), Some(Role::Mid));
    }

    /// The overlay reads it in game, once the champion select is gone.
    #[tokio::test(start_paused = true)]
    async fn the_imported_build_stays_until_the_next_champion_select() {
        let h = H::new(false);
        *h.stats.variants.lock().unwrap() = true;
        h.connect().await;
        h.session(103, true).await;
        sleep_ms(1000).await;
        h.command(Command::ChooseBuild(BuildChoice {
            runes: 1,
            core: 0,
            page: 0,
        }))
        .await;
        h.command(Command::ImportNow).await;
        sleep_ms(1000).await;
        h.send(LcuEvent::Session(None)).await;
        h.send(LcuEvent::Disconnected).await;
        sleep_ms(100).await;
        let kept = h.now().imported_build.expect("kept for the game");
        assert_eq!(kept.core_items.value, vec![3089, 4645, 3020]);
        h.connect().await;
        h.session(61, false).await;
        sleep_ms(100).await;
        assert_eq!(h.now().imported_build, None);
    }
}
