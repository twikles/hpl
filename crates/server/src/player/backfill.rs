//! History filled in the background: the latest ranked games of the players
//! viewed lately, so that their stats, LP gains and « déjà croisés » do not
//! wait for someone to open each page of their history. Background priority
//! (a player's request goes first) and at most [`CALLS`] Riot calls per
//! [`WINDOW`].

use std::collections::{HashSet, VecDeque};
use std::sync::Arc;
use std::time::Duration;

use tokio::time::{sleep_until, Instant};
use tokio_util::sync::CancellationToken;

use super::parse::parse_match;
use super::service::{blocking, now_ms, PlayerError, LP_TRACK_FOR_MS};
use crate::db::Repo;
use crate::riot::client::{PlayerApi, RiotError};

pub const CALLS: usize = 10;
pub const WINDOW: Duration = Duration::from_secs(120);
/// Games listed per player and queue: solo/duo then flex.
pub const GAMES: u32 = 20;
const QUEUES: [u32; 2] = [420, 440];
const EVERY: Duration = Duration::from_secs(30 * 60);
/// Left to the server's start and to the app's first requests.
const FIRST_AFTER: Duration = Duration::from_secs(2 * 60);

/// What a pass needs from one to the next.
#[derive(Default)]
pub struct Backfill {
    calls: VecDeque<Instant>,
    /// Games not to ask for again: already dealt with (one the retention drops
    /// afterwards must not come back every day), gone, unreadable, or with an
    /// erased player.
    skipped: HashSet<String>,
}

/// A refusal that the next call would get too.
fn stops(e: &RiotError) -> bool {
    matches!(
        e,
        RiotError::Http {
            status: 401 | 403 | 429,
            ..
        }
    )
}

impl Backfill {
    /// Waits for room in the window, then books one call.
    async fn turn(&mut self) {
        if self.calls.len() >= CALLS {
            if let Some(oldest) = self.calls.pop_front() {
                sleep_until(oldest + WINDOW).await;
            }
        }
        self.calls.push_back(Instant::now());
    }

    /// One look at every tracked player, the latest viewed first; returns the
    /// games stored. Ends at the first rate limit or refused key.
    pub async fn pass<R: PlayerApi>(
        &mut self,
        riot: &R,
        repo: &Arc<Repo>,
        now: i64,
    ) -> Result<usize, PlayerError> {
        let tracked =
            blocking(repo, move |r| r.tracked_latest_first(now - LP_TRACK_FOR_MS)).await?;
        let mut stored = 0;
        for puuid in tracked {
            for queue in QUEUES {
                self.turn().await;
                let ids = match riot.recent_match_ids(&puuid, 0, GAMES, Some(queue)).await {
                    Ok(ids) => ids,
                    Err(e) if stops(&e) => return Err(e.into()),
                    Err(e) => {
                        tracing::debug!("historique d'un joueur : {}", crate::error_chain(&e));
                        continue;
                    }
                };
                for id in ids {
                    stored += usize::from(self.fetch(riot, repo, id).await?);
                }
            }
        }
        Ok(stored)
    }

    /// Stores one game unless it is there already; `true` when it was added.
    async fn fetch<R: PlayerApi>(
        &mut self,
        riot: &R,
        repo: &Arc<Repo>,
        id: String,
    ) -> Result<bool, PlayerError> {
        if self.skipped.contains(&id) {
            return Ok(false);
        }
        let key = id.clone();
        if blocking(repo, move |r| r.match_summary(&key))
            .await?
            .is_some()
        {
            self.skipped.insert(id);
            return Ok(false);
        }
        self.turn().await;
        let summary = match riot.match_by_id(&id).await {
            Ok(body) => parse_match(&body),
            Err(RiotError::Http { status: 404, .. }) => None,
            Err(e) if stops(&e) => return Err(e.into()),
            // Passing trouble: asked again at the next pass.
            Err(e) => {
                tracing::debug!("partie d'un historique : {}", crate::error_chain(&e));
                return Ok(false);
            }
        };
        let added = match summary {
            Some(m) => {
                blocking(repo, move |r| {
                    let players: Vec<&str> =
                        m.participants.iter().map(|p| p.puuid.as_str()).collect();
                    // Not asked for by anyone: an erased player stays erased.
                    if r.any_forgotten(&players)? {
                        return Ok(false);
                    }
                    r.put_match_summary(&m)?;
                    Ok(true)
                })
                .await?
            }
            None => false,
        };
        self.skipped.insert(id);
        Ok(added)
    }
}

/// A pass every half hour until `cancel`. `riot` should use background
/// priority.
pub async fn run_backfill<R: PlayerApi>(riot: R, repo: Arc<Repo>, cancel: CancellationToken) {
    let mut backfill = Backfill::default();
    let mut wait = FIRST_AFTER;
    loop {
        tokio::select! {
            _ = cancel.cancelled() => return,
            _ = tokio::time::sleep(wait) => {}
        }
        wait = EVERY;
        let pass = tokio::select! {
            _ = cancel.cancelled() => return,
            r = backfill.pass(&riot, &repo, now_ms()) => r,
        };
        match pass {
            Ok(n) if n > 0 => tracing::info!("historique : {n} partie(s) ajoutée(s)"),
            Ok(_) => {}
            Err(e) => tracing::warn!("remplissage de l'historique : {e}"),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use serde_json::{json, Value};

    use super::*;
    use crate::riot::client::{Account, RankedEntryDto, Summoner};

    const NOW: i64 = 1_800_000_000_000;

    #[derive(Default)]
    struct Fake {
        /// Ids listed for every player, solo queue only.
        ids: Vec<String>,
        refuse: Option<u16>,
        log: Mutex<Vec<(String, Instant)>>,
    }

    impl Fake {
        fn listing(ids: impl IntoIterator<Item = usize>) -> Self {
            Fake {
                ids: ids.into_iter().map(|i| format!("EUW1_{i}")).collect(),
                ..Fake::default()
            }
        }
        fn note(&self, call: String) {
            self.log.lock().unwrap().push((call, Instant::now()));
        }
        fn calls(&self) -> Vec<String> {
            self.log
                .lock()
                .unwrap()
                .iter()
                .map(|(c, _)| c.clone())
                .collect()
        }
    }

    impl PlayerApi for Fake {
        async fn account_by_riot_id(&self, _: &str, _: &str) -> Result<Account, RiotError> {
            unreachable!()
        }
        async fn summoner_by_puuid(&self, _: &str) -> Result<Summoner, RiotError> {
            unreachable!()
        }
        async fn ranked_by_puuid(&self, _: &str) -> Result<Vec<RankedEntryDto>, RiotError> {
            unreachable!()
        }
        async fn recent_match_ids(
            &self,
            puuid: &str,
            _: u32,
            _: u32,
            queue: Option<u32>,
        ) -> Result<Vec<String>, RiotError> {
            self.note(format!("ids {puuid} {}", queue.unwrap_or(0)));
            if let Some(status) = self.refuse {
                return Err(RiotError::Http {
                    status,
                    retry_after: None,
                });
            }
            Ok(if queue == Some(420) {
                self.ids.clone()
            } else {
                Vec::new()
            })
        }
        async fn match_by_id(&self, id: &str) -> Result<Value, RiotError> {
            self.note(format!("match {id}"));
            let mut m: Value =
                serde_json::from_str(include_str!("../../tests/fixtures/match_full.json")).unwrap();
            m["metadata"]["matchId"] = json!(id);
            Ok(m)
        }
    }

    fn repo(viewed: &[(&str, i64)]) -> Arc<Repo> {
        let repo = Arc::new(Repo::open(":memory:").unwrap());
        for (puuid, ago) in viewed {
            repo.touch_tracked(puuid, NOW - ago).unwrap();
        }
        repo
    }

    #[tokio::test(start_paused = true)]
    async fn the_missing_games_of_tracked_players_are_stored_once() {
        let repo = repo(&[("a", 500), ("b", 100), ("old", LP_TRACK_FOR_MS + 1)]);
        let fake = Fake::listing(1..=2);
        let mut backfill = Backfill::default();
        assert_eq!(backfill.pass(&fake, &repo, NOW).await.unwrap(), 2);
        assert!(repo.match_summary("EUW1_2").unwrap().is_some());
        // The latest viewed first; a stored game is not fetched again.
        assert_eq!(
            fake.calls(),
            [
                "ids b 420",
                "match EUW1_1",
                "match EUW1_2",
                "ids b 440",
                "ids a 420",
                "ids a 440"
            ]
        );
    }

    /// An old game dropped by the retention is not downloaded every day again.
    #[tokio::test(start_paused = true)]
    async fn a_pruned_game_is_not_fetched_again() {
        let repo = repo(&[("a", 1)]);
        let fake = Fake::listing([1]);
        let mut backfill = Backfill::default();
        assert_eq!(backfill.pass(&fake, &repo, NOW).await.unwrap(), 1);
        repo.prune_match_summaries(i64::MAX, 10).unwrap();
        assert_eq!(backfill.pass(&fake, &repo, NOW).await.unwrap(), 0);
        let fetched = fake.calls();
        assert_eq!(fetched.iter().filter(|c| c.starts_with("match")).count(), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn no_more_than_the_budget_in_any_window() {
        let repo = repo(&[("a", 1)]);
        let fake = Fake::listing(1..=30);
        let start = Instant::now();
        assert_eq!(
            Backfill::default().pass(&fake, &repo, NOW).await.unwrap(),
            30
        );
        let log = fake.log.lock().unwrap();
        for pair in log.windows(CALLS + 1) {
            assert!(pair[CALLS].1 - pair[0].1 >= WINDOW);
        }
        assert!(start.elapsed() >= WINDOW * 3);
    }

    #[tokio::test(start_paused = true)]
    async fn a_rate_limit_ends_the_pass() {
        let repo = repo(&[("a", 1), ("b", 2)]);
        let fake = Fake {
            refuse: Some(429),
            ..Fake::default()
        };
        let pass = Backfill::default().pass(&fake, &repo, NOW).await;
        assert!(matches!(pass, Err(PlayerError::RateLimited)));
        assert_eq!(fake.calls(), ["ids a 420"]);
    }

    #[tokio::test(start_paused = true)]
    async fn a_game_with_an_erased_player_is_neither_stored_nor_asked_twice() {
        let repo = repo(&[("a", 1)]);
        repo.forget_puuid("puuid-3").unwrap();
        let fake = Fake::listing([1]);
        let mut backfill = Backfill::default();
        assert_eq!(backfill.pass(&fake, &repo, NOW).await.unwrap(), 0);
        assert_eq!(backfill.pass(&fake, &repo, NOW).await.unwrap(), 0);
        assert!(repo.match_summary("EUW1_1").unwrap().is_none());
        let fetched = fake.calls();
        assert_eq!(fetched.iter().filter(|c| c.starts_with("match")).count(), 1);
    }
}
