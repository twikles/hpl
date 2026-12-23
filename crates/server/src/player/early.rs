//! Morts avant 10 minutes du joueur consulté sur les parties demandées
//! (`GET /v1/early-deaths/{puuid}`), pour la mission de l'après-partie.
//!
//! La réponse ne coûte aucun appel Riot. Les chronologies manquantes sont
//! lues en fond par [`run_early_fill`], à la priorité de fond et au plus
//! [`CALLS`] par [`WINDOW`] ; on n'en garde que le nombre de morts avant dix
//! minutes de chaque place, sans identifiant de joueur, définitivement (même
//! rétention que la partie).

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use hpl_shared::{EarlyDeath, EarlyDeaths, KillEvent, MatchSummary};
use tokio::sync::Notify;
use tokio::time::{sleep_until, Instant};
use tokio_util::sync::CancellationToken;

use super::timeline::parse_timeline;
use crate::db::Repo;
use crate::riot::client::{RiotError, TimelineApi};

/// Parties par question : les dix dernières.
pub const ASKED_MAX: usize = 10;
/// Appels Riot du remplissage, par fenêtre.
pub const CALLS: usize = 10;
pub const WINDOW: Duration = Duration::from_secs(120);
const BEFORE_MS: u32 = 600_000;
/// Comme la mission : la Faille à cinq contre cinq entre joueurs, seulement
/// (normales, classées, partie rapide, Clash).
const RIFT_QUEUES: [u32; 7] = [400, 420, 430, 440, 480, 490, 700];
const MIN_DURATION_S: u32 = 600;
/// Parties en attente (les plus anciennes demandes sortent).
const QUEUE_MAX: usize = 30;

/// Morts avant dix minutes de chaque place de la partie.
fn count(kills: &[KillEvent], players: usize) -> Vec<u32> {
    let mut deaths = vec![0; players];
    for kill in kills.iter().filter(|k| k.at_ms < BEFORE_MS) {
        if let Some(n) = deaths.get_mut(usize::from(kill.victim)) {
            *n += 1;
        }
    }
    deaths
}

/// Les comptes d'une partie : déjà gardés, ou tirés d'une chronologie déjà
/// ouverte par le joueur. `None` : à demander à Riot.
fn known(repo: &Repo, summary: &MatchSummary) -> crate::db::Result<Option<Option<Vec<u32>>>> {
    let id = &summary.match_id;
    if let Some(found) = repo.early_deaths(id)? {
        return Ok(Some(found));
    }
    let Some(opened) = repo.match_timeline(id)? else {
        return Ok(None);
    };
    // Une chronologie gardée avant les événements datés ne compte pas.
    let counted = match opened {
        Some(t) => match t.events {
            Some(e) => Some(count(&e.kills, summary.participants.len())),
            None => return Ok(None),
        },
        None => None,
    };
    repo.put_early_deaths(id, counted.as_deref())?;
    Ok(Some(counted))
}

/// Ce que la route et le remplissage partagent.
#[derive(Default)]
pub struct EarlyState {
    queue: Mutex<VecDeque<String>>,
    notify: Notify,
}

impl EarlyState {
    fn queue(&self) -> std::sync::MutexGuard<'_, VecDeque<String>> {
        self.queue.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Ce qui est connu pour `puuid` ; le reste est mis en file.
    pub fn answer(
        &self,
        repo: &Repo,
        puuid: &str,
        ids: &[String],
    ) -> crate::db::Result<EarlyDeaths> {
        let mut out = EarlyDeaths::default();
        for id in ids.iter().take(ASKED_MAX) {
            let Some(summary) = repo.match_summary(id)? else {
                continue;
            };
            let Some(seat) = summary.participants.iter().position(|p| p.puuid == puuid) else {
                continue;
            };
            if summary.remake
                || !RIFT_QUEUES.contains(&summary.queue_id)
                || summary.duration_s < MIN_DURATION_S
            {
                continue;
            }
            match known(repo, &summary)? {
                Some(counts) => {
                    if let Some(&deaths) = counts.as_ref().and_then(|c| c.get(seat)) {
                        out.games.push(EarlyDeath {
                            match_id: id.clone(),
                            deaths,
                        });
                    }
                }
                None => {
                    out.pending = true;
                    let mut queue = self.queue();
                    if !queue.contains(id) {
                        if queue.len() >= QUEUE_MAX {
                            queue.pop_front();
                        }
                        queue.push_back(id.clone());
                    }
                    drop(queue);
                    self.notify.notify_one();
                }
            }
        }
        Ok(out)
    }
}

/// Le remplissage en fond.
pub struct EarlyFill {
    state: Arc<EarlyState>,
    repo: Arc<Repo>,
    calls: VecDeque<Instant>,
}

impl EarlyFill {
    pub fn new(state: Arc<EarlyState>, repo: Arc<Repo>) -> Self {
        Self {
            state,
            repo,
            calls: VecDeque::new(),
        }
    }

    /// Une partie de la file ; `false` quand elle est vide. Une erreur est un
    /// refus que l'appel suivant recevrait aussi.
    pub async fn step<R: TimelineApi>(&mut self, riot: &R) -> Result<bool, RiotError> {
        let Some(id) = self.state.queue().pop_front() else {
            return Ok(false);
        };
        let key = id.clone();
        // Entre-temps, le joueur a pu ouvrir la partie : aucun appel alors.
        let wanted = self
            .db(move |repo| {
                Ok(match repo.match_summary(&key)? {
                    Some(m) if known(repo, &m)?.is_none() => Some(m),
                    _ => None,
                })
            })
            .await;
        let Some(Some(summary)) = wanted else {
            return Ok(true);
        };
        self.turn().await;
        let counts = match riot.match_timeline(&id).await {
            // Illisible : gardée comme indisponible, jamais redemandée.
            Ok(body) => parse_timeline(&body, &summary)
                .and_then(|t| t.events)
                .map(|e| count(&e.kills, summary.participants.len())),
            Err(RiotError::Http { status: 404, .. }) => None,
            Err(
                e @ RiotError::Http {
                    status: 401 | 403 | 429,
                    ..
                },
            ) => return Err(e),
            Err(e) => {
                tracing::debug!("chronologie de fond : {}", crate::error_chain(&e));
                return Ok(true);
            }
        };
        self.db(move |repo| repo.put_early_deaths(&id, counts.as_deref()))
            .await;
        Ok(true)
    }

    /// Attend une place dans la fenêtre, puis la prend.
    async fn turn(&mut self) {
        if self.calls.len() >= CALLS {
            if let Some(oldest) = self.calls.pop_front() {
                sleep_until(oldest + WINDOW).await;
            }
        }
        self.calls.push_back(Instant::now());
    }

    async fn db<T: Send + 'static>(
        &self,
        f: impl FnOnce(&Repo) -> crate::db::Result<T> + Send + 'static,
    ) -> Option<T> {
        let repo = self.repo.clone();
        match tokio::task::spawn_blocking(move || f(&repo)).await {
            Ok(Ok(v)) => Some(v),
            Ok(Err(e)) => {
                tracing::warn!("base, chronologies de fond : {}", crate::error_chain(&e));
                None
            }
            Err(e) => {
                tracing::warn!("base, chronologies de fond : {e}");
                None
            }
        }
    }
}

/// Lit les chronologies demandées jusqu'à `cancel`. `riot` doit être à la
/// priorité de fond.
pub async fn run_early_fill<R: TimelineApi>(
    riot: R,
    mut fill: EarlyFill,
    cancel: CancellationToken,
) {
    loop {
        let step = tokio::select! {
            _ = cancel.cancelled() => return,
            s = fill.step(&riot) => s,
        };
        match step {
            Ok(true) => continue,
            Ok(false) => {}
            Err(e) => {
                tracing::warn!("chronologies de fond : {}", crate::error_chain(&e));
                fill.state.queue().clear();
            }
        }
        tokio::select! {
            _ = cancel.cancelled() => return,
            _ = fill.state.notify.notified() => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU16, Ordering};

    use serde_json::{json, Value};

    use super::*;
    use crate::player::parse::parse_match;

    #[derive(Default)]
    struct Fake {
        calls: Mutex<Vec<String>>,
        refuse: AtomicU16,
    }

    impl TimelineApi for Fake {
        async fn match_timeline(&self, id: &str) -> Result<Value, RiotError> {
            self.calls.lock().unwrap().push(id.to_string());
            let status = self.refuse.load(Ordering::Relaxed);
            if status != 0 {
                return Err(RiotError::Http {
                    status,
                    retry_after: None,
                });
            }
            let kill = |ms: u32, victim: u32| json!({"type": "CHAMPION_KILL", "timestamp": ms, "killerId": 2, "victimId": victim});
            Ok(json!({
                "metadata": {"participants": ["me", "other"]},
                "info": {"frames": [{"events": [
                    kill(200_000, 1), kill(599_999, 1), kill(600_000, 1), kill(700_000, 1), kill(100_000, 2)
                ]}]}
            }))
        }
    }

    fn summary(id: &str, queue: u32, duration: u32, remake: bool) -> MatchSummary {
        let p =
            |name: &str| json!({"puuid": name, "teamId": 100, "gameEndedInEarlySurrender": remake});
        parse_match(
            &json!({"metadata": {"matchId": id}, "info": {"queueId": queue,
            "gameCreation": 5, "gameDuration": duration, "gameEndTimestamp": 9,
            "participants": [p("me"), p("other")]}}),
        )
        .unwrap()
    }

    fn repo() -> (Arc<Repo>, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let repo = Repo::open(dir.path().join("t.db").to_str().unwrap()).unwrap();
        repo.put_match_summary(&summary("A", 420, 1800, false))
            .unwrap();
        repo.put_match_summary(&summary("B", 400, 1800, false))
            .unwrap();
        repo.put_match_summary(&summary("ARAM", 450, 1800, false))
            .unwrap();
        repo.put_match_summary(&summary("RMK", 420, 200, true))
            .unwrap();
        repo.put_match_summary(&summary("SHORT", 420, 500, false))
            .unwrap();
        (Arc::new(repo), dir)
    }

    fn ids(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    fn deaths(found: &EarlyDeaths) -> Vec<(&str, u32)> {
        found
            .games
            .iter()
            .map(|g| (g.match_id.as_str(), g.deaths))
            .collect()
    }

    const ALL: [&str; 6] = ["A", "B", "ARAM", "RMK", "SHORT", "unknown"];

    #[tokio::test]
    async fn missing_timelines_are_read_once_in_the_background() {
        let (repo, _dir) = repo();
        let state = Arc::new(EarlyState::default());
        let fake = Fake::default();
        let mut fill = EarlyFill::new(state.clone(), repo.clone());
        let first = state.answer(&repo, "me", &ids(&ALL)).unwrap();
        assert!(first.pending && first.games.is_empty());
        assert!(
            fake.calls.lock().unwrap().is_empty(),
            "the request costs nothing"
        );
        while fill.step(&fake).await.unwrap() {}
        // Neither ARAM, remakes, short nor unknown games.
        assert_eq!(*fake.calls.lock().unwrap(), ["A", "B"]);
        let done = state.answer(&repo, "me", &ids(&ALL)).unwrap();
        assert!(!done.pending);
        assert_eq!(deaths(&done), [("A", 2), ("B", 2)]);
        // The other player of the same games: no further call.
        assert_eq!(
            deaths(&state.answer(&repo, "other", &ids(&["A"])).unwrap()),
            [("A", 1)]
        );
        // Someone who did not play them learns nothing.
        assert!(state
            .answer(&repo, "stranger", &ids(&["A"]))
            .unwrap()
            .games
            .is_empty());
        while fill.step(&fake).await.unwrap() {}
        assert_eq!(fake.calls.lock().unwrap().len(), 2);
        // Only the counts are kept.
        assert!(repo.match_timeline("A").unwrap().is_none());
    }

    #[tokio::test]
    async fn a_missing_timeline_is_remembered_and_a_rate_limit_passed_up() {
        let (repo, _dir) = repo();
        let state = Arc::new(EarlyState::default());
        let fake = Fake::default();
        let mut fill = EarlyFill::new(state.clone(), repo.clone());
        fake.refuse.store(429, Ordering::Relaxed);
        state.answer(&repo, "me", &ids(&["A"])).unwrap();
        assert!(fill.step(&fake).await.is_err());
        fake.refuse.store(404, Ordering::Relaxed);
        state.answer(&repo, "me", &ids(&["A"])).unwrap();
        while fill.step(&fake).await.unwrap() {}
        let done = state.answer(&repo, "me", &ids(&["A"])).unwrap();
        assert!(!done.pending && done.games.is_empty());
        assert_eq!(fake.calls.lock().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn a_timeline_already_opened_costs_no_call() {
        let (repo, _dir) = repo();
        let state = Arc::new(EarlyState::default());
        let fake = Fake::default();
        let body = fake.match_timeline("A").await.unwrap();
        let summary = repo.match_summary("A").unwrap().unwrap();
        let full = parse_timeline(&body, &summary).unwrap();
        repo.put_match_timeline("A", Some(&full)).unwrap();
        let found = state.answer(&repo, "me", &ids(&["A"])).unwrap();
        assert_eq!(deaths(&found), [("A", 2)]);
        assert!(!found.pending);
    }

    #[tokio::test]
    async fn an_unreadable_timeline_is_not_asked_for_again() {
        struct Junk(std::sync::atomic::AtomicUsize);
        impl TimelineApi for Junk {
            async fn match_timeline(&self, _: &str) -> Result<Value, RiotError> {
                self.0.fetch_add(1, Ordering::Relaxed);
                Ok(json!({"info": {}}))
            }
        }
        let (repo, _dir) = repo();
        let state = Arc::new(EarlyState::default());
        let junk = Junk(Default::default());
        let mut fill = EarlyFill::new(state.clone(), repo.clone());
        for _ in 0..3 {
            state.answer(&repo, "me", &ids(&["A"])).unwrap();
            while fill.step(&junk).await.unwrap() {}
        }
        assert_eq!(junk.0.load(Ordering::Relaxed), 1);
        assert!(!state.answer(&repo, "me", &ids(&["A"])).unwrap().pending);
    }

    #[test]
    fn only_the_five_a_side_rift_counts() {
        let (repo, _dir) = repo();
        for (id, queue) in [("URF", 900), ("ARENA", 1700), ("BOTS", 850)] {
            repo.put_match_summary(&summary(id, queue, 1800, false))
                .unwrap();
        }
        let found = EarlyState::default()
            .answer(&repo, "me", &ids(&["URF", "ARENA", "BOTS"]))
            .unwrap();
        assert!(!found.pending && found.games.is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn the_filling_keeps_to_its_window() {
        let (repo, _dir) = repo();
        let state = Arc::new(EarlyState::default());
        let fake = Fake::default();
        let mut fill = EarlyFill::new(state.clone(), repo.clone());
        fill.calls = (0..CALLS).map(|_| Instant::now()).collect();
        state.answer(&repo, "me", &ids(&["A"])).unwrap();
        let start = Instant::now();
        assert!(fill.step(&fake).await.unwrap());
        assert!(start.elapsed() >= WINDOW);
    }

    #[test]
    fn erasing_a_player_and_the_retention_drop_the_counts() {
        let (repo, _dir) = repo();
        repo.put_early_deaths("A", Some(&[1, 0])).unwrap();
        repo.put_early_deaths("gone", Some(&[1, 0])).unwrap();
        assert_eq!(repo.early_deaths("gone").unwrap(), None);
        repo.forget_puuid("other").unwrap();
        assert_eq!(repo.early_deaths("A").unwrap(), None);
        repo.put_match_summary(&summary("C", 420, 1800, false))
            .unwrap();
        repo.put_early_deaths("C", None).unwrap();
        repo.prune_match_timelines(10, 100).unwrap();
        assert_eq!(repo.early_deaths("C").unwrap(), None);
    }
}
