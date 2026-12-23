//! Loading screen (`GET /v1/live/{puuid}/loading`): solo/duo rank and 3 and
//! 30 day records of the players of the running game.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU32};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use futures_util::stream::{self, StreamExt};
use hpl_shared::{LiveParticipant, LoadingPlayer, LoadingRecord, LoadingScreen, MatchSummary};

use super::cache::BoundedTtl;
use super::players::Spend;
use super::{LiveError, LiveService};
use crate::db::Repo;
use crate::flights::Flights;
use crate::player::parse::parse_match;
use crate::riot::client::{LiveApi, PlayerApi, RANKED_IDS_MAX};

/// Riot calls for one game, however many times it is asked (the spectator
/// call aside): up to 10 ranks, 10 lists of 30 days, 10 of 3 days, and what
/// is left for match bodies. They also count in the window shared with the
/// live details.
pub const LOADING_CALLS_PER_GAME: u32 = 40;
pub(super) const DAY_S: i64 = 86_400;
const GAME_SPENT_TTL: Duration = Duration::from_secs(3600);
const LIST_TTL: Duration = Duration::from_secs(30 * 60);
const OUTCOME_TTL: Duration = Duration::from_secs(3600);
const MAX_GAMES: usize = 1024;
const MAX_LISTS: usize = 4096;
const MAX_OUTCOMES: usize = 8192;

/// What a record needs from a finished game.
struct Outcome {
    remake: bool,
    wins: HashMap<String, bool>,
}

impl Outcome {
    fn of(m: &MatchSummary) -> Outcome {
        Outcome {
            remake: m.remake,
            wins: m
                .participants
                .iter()
                .map(|p| (p.puuid.clone(), p.win))
                .collect(),
        }
    }
}

pub(super) struct LoadingState {
    pub(super) repo: Option<Arc<Repo>>,
    /// Calls already made for each game.
    spent: BoundedTtl<Arc<AtomicU32>>,
    /// Ranked ids by `days:puuid`.
    pub(super) lists: Arc<BoundedTtl<Vec<String>>>,
    outcomes: BoundedTtl<Outcome>,
    /// One request per game at a time.
    turns: Flights,
    /// Serialises the creation of a game's counter.
    counters: Mutex<()>,
}

impl Default for LoadingState {
    fn default() -> Self {
        Self {
            repo: None,
            spent: BoundedTtl::new(GAME_SPENT_TTL, MAX_GAMES),
            lists: Arc::new(BoundedTtl::new(LIST_TTL, MAX_LISTS)),
            outcomes: BoundedTtl::new(OUTCOME_TTL, MAX_OUTCOMES),
            turns: Flights::default(),
            counters: Mutex::new(()),
        }
    }
}

impl LoadingState {
    fn counter(&self, game: &str) -> Arc<AtomicU32> {
        let _lock = self.counters.lock().unwrap_or_else(|e| e.into_inner());
        match self.spent.get(game) {
            Some(n) => n.as_ref().clone(),
            None => {
                let n = Arc::<AtomicU32>::default();
                self.spent.put(game.to_string(), Arc::new(n.clone()));
                n
            }
        }
    }

    /// Runs a database read or write off the async threads.
    pub(super) async fn db<T: Send + 'static>(
        &self,
        f: impl FnOnce(&Repo) -> crate::db::Result<T> + Send + 'static,
    ) -> Option<T> {
        let repo = self.repo.clone()?;
        match tokio::task::spawn_blocking(move || f(&repo)).await {
            Ok(Ok(v)) => Some(v),
            Ok(Err(e)) => {
                tracing::warn!("base, écran de chargement : {}", crate::error_chain(&e));
                None
            }
            Err(e) => {
                tracing::warn!("base, écran de chargement : {e}");
                None
            }
        }
    }

    /// Without a database nothing was erased; a failed read counts as erased.
    pub(super) async fn forgotten(&self, puuids: Vec<String>) -> bool {
        if self.repo.is_none() {
            return false;
        }
        self.db(move |r| {
            let ids: Vec<&str> = puuids.iter().map(String::as_str).collect();
            r.any_forgotten(&ids)
        })
        .await
        .unwrap_or(true)
    }

    fn record(&self, puuid: &str, days: i64) -> Option<LoadingRecord> {
        let ids = self.lists.get(&list_key(puuid, days))?;
        let mut r = LoadingRecord::default();
        for id in ids.iter() {
            let outcome = self.outcomes.get(id);
            if outcome.as_ref().is_some_and(|o| o.remake) {
                continue;
            }
            r.games += 1;
            if let Some(&win) = outcome.as_ref().and_then(|o| o.wins.get(puuid)) {
                r.analyzed += 1;
                r.wins += u32::from(win);
            }
        }
        r.complete = r.analyzed == r.games && ids.len() < RANKED_IDS_MAX;
        Some(r)
    }
}

pub(super) fn list_key(puuid: &str, days: i64) -> String {
    format!("{days}:{puuid}")
}

pub(super) fn now_s() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs() as i64)
}

impl<R: LiveApi + PlayerApi> LiveService<R> {
    /// Stored matches cost no call, and fetched ones are stored.
    pub fn with_repo(mut self, repo: Arc<Repo>) -> Self {
        self.loading.repo = Some(repo);
        self
    }

    async fn fetch_list(&self, spend: &Spend<'_>, puuid: &str, days: i64) {
        let key = list_key(puuid, days);
        if self.loading.lists.get(&key).is_some() {
            return;
        }
        // No game in thirty days: none in three either, without asking.
        if days == 3
            && self
                .loading
                .lists
                .get(&list_key(puuid, 30))
                .is_some_and(|month| month.is_empty())
        {
            self.loading.lists.put(key, Arc::new(Vec::new()));
            return;
        }
        if !spend.permit() {
            return;
        }
        let since = now_s() - days * DAY_S;
        match self.riot.ranked_ids_since(puuid, since).await {
            Ok(ids) => self.loading.lists.put(key, Arc::new(ids)),
            Err(e) => {
                tracing::debug!("parties classées d'un joueur : {}", crate::error_chain(&e));
                spend.on_error(&e);
            }
        }
    }

    async fn fetch_outcome(&self, spend: &Spend<'_>, id: String) {
        if !spend.permit() {
            return;
        }
        let body = match self.riot.match_by_id(&id).await {
            Ok(body) => body,
            Err(e) => {
                tracing::debug!("partie d'un joueur : {}", crate::error_chain(&e));
                spend.on_error(&e);
                return;
            }
        };
        let Some(summary) = parse_match(&body) else {
            return;
        };
        self.loading
            .outcomes
            .put(id, Arc::new(Outcome::of(&summary)));
        let puuids = summary.participants.iter().map(|p| p.puuid.clone());
        if !self.loading.forgotten(puuids.collect()).await {
            self.loading
                .db(move |r| r.put_match_summary(&summary))
                .await;
        }
    }

    /// Ranks, then id lists, then as many unknown games as the budget allows,
    /// the newest of each player in turn.
    async fn fetch_records(&self, spend: &Spend<'_>, puuids: &[&str]) {
        let n = self.details.limits.concurrency.max(1);
        stream::iter(puuids)
            .for_each_concurrent(n, |p| self.fetch_rank(spend, p))
            .await;
        for days in [30, 3] {
            stream::iter(puuids)
                .for_each_concurrent(n, |p| self.fetch_list(spend, p, days))
                .await;
        }
        let lists: Vec<_> = puuids
            .iter()
            .filter_map(|p| self.loading.lists.get(&list_key(p, 30)))
            .collect();
        let longest = lists.iter().map(|l| l.len()).max().unwrap_or(0);
        let mut seen = HashSet::new();
        let mut wanted: Vec<String> = (0..longest)
            .flat_map(|i| lists.iter().filter_map(move |l| l.get(i)))
            .filter(|id| seen.insert(id.as_str()) && self.loading.outcomes.get(id).is_none())
            .cloned()
            .collect();
        let ids = wanted.clone();
        let stored = self
            .loading
            .db(move |r| {
                ids.iter()
                    .filter_map(|id| r.match_summary(id).transpose())
                    .collect::<crate::db::Result<Vec<_>>>()
            })
            .await
            .unwrap_or_default();
        for m in &stored {
            self.loading
                .outcomes
                .put(m.match_id.clone(), Arc::new(Outcome::of(m)));
        }
        wanted.retain(|id| self.loading.outcomes.get(id).is_none());
        stream::iter(wanted)
            .for_each_concurrent(n, |id| self.fetch_outcome(spend, id))
            .await;
    }

    /// The loading screen of the player's game. Custom games are not analysed;
    /// hidden players are never looked up. `partial` when something is missing.
    pub async fn loading(&self, puuid: &str) -> Result<LoadingScreen, LiveError> {
        let game = self.game(puuid).await?;
        let mut screen = LoadingScreen {
            game_id: game.game_id,
            queue_id: game.queue_id,
            // Queue 0 is a custom game.
            custom: game.queue_id == 0,
            ..LoadingScreen::default()
        };
        if screen.custom {
            return Ok(screen);
        }
        let key = game.game_id.to_string();
        let _turn = self.loading.turns.turn(&key).await;

        let mut visible: Vec<&LiveParticipant> = Vec::new();
        for p in &game.participants {
            if !p.bot
                && !p.puuid.is_empty()
                && p.riot_id.is_some()
                && !self.loading.forgotten(vec![p.puuid.clone()]).await
            {
                visible.push(p);
            }
        }
        let puuids: Vec<&str> = visible.iter().map(|p| p.puuid.as_str()).collect();
        let spend = Spend {
            game_calls: self.loading.counter(&key),
            per_game: LOADING_CALLS_PER_GAME,
            stop: AtomicBool::new(false),
            state: &self.details,
        };
        // Whatever finished is cached when the deadline cuts the rest.
        let _ = tokio::time::timeout(
            self.details.limits.deadline,
            self.fetch_records(&spend, &puuids),
        )
        .await;

        for p in &game.participants {
            let mut out = LoadingPlayer {
                champion_id: p.champion_id,
                team_id: p.team_id,
                hidden: !puuids.contains(&p.puuid.as_str()),
                ..LoadingPlayer::default()
            };
            if !out.hidden {
                out.puuid = p.puuid.clone();
                out.riot_id = p.riot_id.clone();
                let ranks = self.details.ranks.get(&p.puuid);
                out.rank_known = ranks.is_some();
                out.solo = ranks.and_then(|r| r.solo.clone());
                out.days3 = self.loading.record(&p.puuid, 3);
                out.days30 = self.loading.record(&p.puuid, 30);
                let missing = |r: Option<LoadingRecord>| r.is_none_or(|r| r.analyzed < r.games);
                screen.partial |= !out.rank_known || missing(out.days3) || missing(out.days30);
            }
            screen.players.push(out);
        }
        Ok(screen)
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::Mutex;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    use hpl_shared::{LoadingPlayer, LoadingRecord};
    use serde_json::json;

    use super::*;
    use crate::riot::client::{
        Account, CurrentGameDto, CurrentParticipantDto, MasteryDto, RankedEntryDto, RiotError,
        Summoner,
    };

    fn not_found() -> RiotError {
        RiotError::Http {
            status: 404,
            retry_after: None,
        }
    }

    fn now_s() -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64
    }

    /// Ten players `p0`..`p9`; `p9` hides their name, plus one bot.
    #[derive(Default)]
    struct Fake {
        queue: u32,
        /// Recent (under 3 days) and older ranked ids of each player.
        recent: Vec<&'static str>,
        older: Vec<&'static str>,
        /// Give each player their own ids (`M-p0-0`…) instead.
        own_games: usize,
        /// Ids of remade games.
        remakes: Vec<&'static str>,
        calls: AtomicU64,
        match_calls: Mutex<Vec<String>>,
        asked: Mutex<Vec<String>>,
    }

    impl Fake {
        fn ranked() -> Fake {
            Fake {
                queue: 420,
                recent: vec!["A"],
                older: vec!["B", "C"],
                ..Fake::default()
            }
        }
        fn count(&self) -> u64 {
            self.calls.load(Ordering::Relaxed)
        }
        fn call(&self, puuid: &str) {
            self.calls.fetch_add(1, Ordering::Relaxed);
            self.asked.lock().unwrap().push(puuid.to_string());
        }
    }

    impl LiveApi for Arc<Fake> {
        async fn current_game(&self, _: &str) -> Result<CurrentGameDto, RiotError> {
            Ok(CurrentGameDto {
                game_id: 7,
                game_queue_config_id: self.queue,
                participants: (0..10)
                    .map(|i| CurrentParticipantDto {
                        champion_id: 100 + i,
                        team_id: if i < 5 { 100 } else { 200 },
                        puuid: Some(format!("p{i}")),
                        riot_id: (i != 9).then(|| format!("Joueur{i}#EUW")),
                        ..Default::default()
                    })
                    .chain([CurrentParticipantDto {
                        bot: true,
                        champion_id: 1,
                        team_id: 200,
                        ..Default::default()
                    }])
                    .collect(),
                ..Default::default()
            })
        }
        async fn mastery_of(&self, _: &str, _: u32) -> Result<MasteryDto, RiotError> {
            Err(not_found())
        }
        async fn ranked_ids_since(
            &self,
            puuid: &str,
            start_time_s: i64,
        ) -> Result<Vec<String>, RiotError> {
            self.call(puuid);
            let three_days = start_time_s > now_s() - 4 * 86_400;
            if self.own_games > 0 {
                let n = if three_days { 2 } else { self.own_games };
                return Ok((0..n).map(|i| format!("M-{puuid}-{i}")).collect());
            }
            let mut ids = self.recent.clone();
            if !three_days {
                ids.extend(&self.older);
            }
            Ok(ids.into_iter().map(String::from).collect())
        }
    }

    impl PlayerApi for Arc<Fake> {
        async fn account_by_riot_id(&self, _: &str, _: &str) -> Result<Account, RiotError> {
            Err(not_found())
        }
        async fn summoner_by_puuid(&self, _: &str) -> Result<Summoner, RiotError> {
            Err(not_found())
        }
        async fn ranked_by_puuid(&self, puuid: &str) -> Result<Vec<RankedEntryDto>, RiotError> {
            self.call(puuid);
            Ok(Vec::new())
        }
        async fn recent_match_ids(
            &self,
            _: &str,
            _: u32,
            _: u32,
            _: Option<u32>,
        ) -> Result<Vec<String>, RiotError> {
            Err(not_found())
        }
        async fn match_by_id(&self, id: &str) -> Result<serde_json::Value, RiotError> {
            self.calls.fetch_add(1, Ordering::Relaxed);
            self.match_calls.lock().unwrap().push(id.to_string());
            Ok(body(id, self.remakes.contains(&id)))
        }
    }

    /// Everyone is in it; even players win.
    fn body(id: &str, remake: bool) -> serde_json::Value {
        let participants: Vec<_> = (0..10)
            .map(|i| {
                json!({"puuid": format!("p{i}"), "win": i % 2 == 0, "teamId": 100,
                    "gameEndedInEarlySurrender": remake})
            })
            .collect();
        json!({"metadata": {"matchId": id}, "info": {"queueId": 420,
            "gameCreation": 1, "gameDuration": 1800, "gameEndTimestamp": 2,
            "participants": participants}})
    }

    fn service(fake: Fake) -> (LiveService<Arc<Fake>>, Arc<Fake>) {
        let fake = Arc::new(fake);
        (
            LiveService::with_ttl(fake.clone(), Duration::from_secs(60)),
            fake,
        )
    }

    fn record(games: u32, wins: u32, analyzed: u32) -> Option<LoadingRecord> {
        Some(LoadingRecord {
            games,
            wins,
            analyzed,
            complete: games == analyzed,
        })
    }

    #[tokio::test]
    async fn records_of_three_and_thirty_days_cost_each_shared_match_once() {
        let (svc, fake) = service(Fake::ranked());
        let screen = svc.loading("p0").await.unwrap();
        assert_eq!((screen.game_id, screen.queue_id), (7, 420));
        assert!(!screen.custom && !screen.partial);
        let p0 = &screen.players[0];
        assert!(p0.rank_known && p0.solo.is_none());
        assert_eq!(p0.days3, record(1, 1, 1));
        assert_eq!(p0.days30, record(3, 3, 3));
        assert_eq!(screen.players[1].days30, record(3, 0, 3));
        // 9 ranks, 9 + 9 lists, 3 matches.
        assert_eq!(fake.count(), 30);
        let mut fetched = fake.match_calls.lock().unwrap().clone();
        fetched.sort();
        assert_eq!(fetched, ["A", "B", "C"]);
        // Asking again is free.
        assert_eq!(svc.loading("p0").await.unwrap(), screen);
        assert_eq!(fake.count(), 30);
    }

    #[tokio::test]
    async fn hidden_players_and_bots_are_neither_looked_up_nor_named() {
        let (svc, fake) = service(Fake::ranked());
        let screen = svc.loading("p0").await.unwrap();
        assert_eq!(screen.players.len(), 11);
        for (i, champion_id) in [(9, 109), (10, 1)] {
            let p: &LoadingPlayer = &screen.players[i];
            assert_eq!(
                *p,
                LoadingPlayer {
                    champion_id,
                    team_id: 200,
                    hidden: true,
                    ..LoadingPlayer::default()
                }
            );
        }
        assert!(!fake.asked.lock().unwrap().iter().any(|p| p == "p9"));
    }

    #[tokio::test]
    async fn a_forgotten_player_is_treated_as_hidden_and_their_games_are_not_stored() {
        let repo = Arc::new(Repo::open(":memory:").unwrap());
        repo.forget_puuid("p1").unwrap();
        let (svc, fake) = service(Fake::ranked());
        let svc = svc.with_repo(repo.clone());
        let screen = svc.loading("p0").await.unwrap();
        assert!(screen.players[1].hidden && screen.players[1].puuid.is_empty());
        assert!(!fake.asked.lock().unwrap().iter().any(|p| p == "p1"));
        assert_eq!(repo.match_summary("A").unwrap(), None);
    }

    #[tokio::test]
    async fn stored_matches_cost_no_call_and_fetched_ones_are_stored() {
        let repo = Arc::new(Repo::open(":memory:").unwrap());
        let stored = crate::player::parse::parse_match(&body("A", false)).unwrap();
        repo.put_match_summary(&stored).unwrap();
        let (svc, fake) = service(Fake::ranked());
        let svc = svc.with_repo(repo.clone());
        svc.loading("p0").await.unwrap();
        let mut fetched = fake.match_calls.lock().unwrap().clone();
        fetched.sort();
        assert_eq!(fetched, ["B", "C"]);
        assert!(repo.match_summary("B").unwrap().is_some());
    }

    #[tokio::test]
    async fn a_custom_game_is_not_analysed() {
        let (svc, fake) = service(Fake {
            queue: 0,
            ..Fake::ranked()
        });
        let screen = svc.loading("p0").await.unwrap();
        assert!(screen.custom && screen.players.is_empty() && !screen.partial);
        assert_eq!(fake.count(), 0);
    }

    #[tokio::test]
    async fn one_game_never_costs_more_than_its_budget_and_says_what_is_missing() {
        let (svc, fake) = service(Fake {
            own_games: 30,
            ..Fake::ranked()
        });
        let first = svc.loading("p0").await.unwrap();
        svc.loading("p0").await.unwrap();
        assert_eq!(fake.count(), u64::from(LOADING_CALLS_PER_GAME));
        assert!(first.partial);
        let p0 = first.players[0].days30.unwrap();
        assert_eq!((p0.games, p0.complete), (30, false));
        assert!(p0.analyzed < 30 && p0.wins == p0.analyzed);
        // The 13 calls left after ranks and lists are shared between players.
        assert!(first.players[..9]
            .iter()
            .all(|p| p.days30.unwrap().analyzed >= 1));
    }

    #[tokio::test]
    async fn remakes_leave_the_record_and_a_full_list_is_not_complete() {
        let (svc, _) = service(Fake {
            remakes: vec!["B"],
            ..Fake::ranked()
        });
        let screen = svc.loading("p0").await.unwrap();
        assert_eq!(screen.players[0].days30, record(2, 2, 2));
        // A list of 100 ids may be cut: never complete, even fully read.
        let repo = Arc::new(Repo::open(":memory:").unwrap());
        for i in 0..100 {
            let m = crate::player::parse::parse_match(&body(&format!("M-p0-{i}"), false)).unwrap();
            repo.put_match_summary(&m).unwrap();
        }
        let (svc, _) = service(Fake {
            own_games: 100,
            ..Fake::ranked()
        });
        let screen = svc.with_repo(repo).loading("p0").await.unwrap();
        let p0 = screen.players[0].days30.unwrap();
        assert_eq!((p0.games, p0.analyzed, p0.complete), (100, 100, false));
    }
}
