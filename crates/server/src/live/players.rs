//! Rank and champion mastery of the ten players of a live game
//! (`GET /v1/live/{puuid}/players`).
//!
//! Sources (community OpenAPI schema, github.com/MingweiSamuel/riotapi-schema):
//! `GET /lol/league/v4/entries/by-puuid/{encryptedPUUID}` and
//! `GET /lol/champion-mastery/v4/champion-masteries/by-puuid/{encryptedPUUID}/by-champion/{championId}`
//! (404 = the player never played the champion: first game on it).
//!
//! Quota budget, written as constants and tested:
//! - at most [`DETAILS_CALLS_PER_GAME`] = 20 Riot calls for one game (10 ranks,
//!   then 10 masteries; bots cost nothing);
//! - at most [`DETAILS_WINDOW_CAP`] calls per [`DETAILS_WINDOW`] over all games,
//!   so these calls never take more than a bounded share of the interactive
//!   budget that profile requests also use;
//! - keyless requests take at most half of that window;
//! - everything fetched is cached per player (rank 10 min, mastery 30 min) and
//!   the whole answer per game (5 min): a retry only pays for what is missing;
//! - a 429 stops the remaining calls of that request, and the answer is
//!   marked `partial` instead of failing.

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use futures_util::stream::{self, StreamExt};
use hpl_shared::{
    CurrentRank, LiveDetails, LiveGame, LiveMastery, LiveParticipant, LivePlayerDetail, MatchRanks,
    RankedEntry, RankedQueue,
};

use super::cache::BoundedTtl;
use super::{LiveError, LiveService};
use crate::flights::Flights;
use crate::riot::client::{LiveApi, PlayerApi, RiotError};

/// Riot calls for one game: 10 ranks + 10 masteries.
pub const DETAILS_CALLS_PER_GAME: u32 = 20;
/// Riot calls for these details, all games together, per window.
pub const DETAILS_WINDOW: Duration = Duration::from_secs(120);
pub const DETAILS_WINDOW_CAP: usize = 40;
/// Concurrent calls (the shared limiter paces them anyway).
pub const DETAILS_CONCURRENCY: usize = 4;
/// A request gives up waiting after this long and answers what it has.
pub const DETAILS_DEADLINE: Duration = Duration::from_secs(12);
pub const DETAILS_TTL: Duration = Duration::from_secs(5 * 60);
pub const RANK_TTL: Duration = Duration::from_secs(10 * 60);
pub const MASTERY_TTL: Duration = Duration::from_secs(30 * 60);
/// Caps on the caches above (oldest entries go first).
pub const MAX_CACHED_GAMES: usize = 256;
pub const MAX_CACHED_PLAYERS: usize = 2048;

#[derive(Clone, Copy, Debug)]
pub struct DetailsLimits {
    pub per_game: u32,
    pub window: Duration,
    pub window_cap: usize,
    pub concurrency: usize,
    pub deadline: Duration,
}

impl Default for DetailsLimits {
    fn default() -> Self {
        Self {
            per_game: DETAILS_CALLS_PER_GAME,
            window: DETAILS_WINDOW,
            window_cap: DETAILS_WINDOW_CAP,
            concurrency: DETAILS_CONCURRENCY,
            deadline: DETAILS_DEADLINE,
        }
    }
}

/// Sliding window of the calls spent on details, all games together.
pub struct CallBudget {
    window: Duration,
    cap: usize,
    spent: Mutex<VecDeque<Instant>>,
}

impl CallBudget {
    pub fn new(window: Duration, cap: usize) -> Self {
        Self {
            window,
            cap,
            spent: Mutex::new(VecDeque::new()),
        }
    }

    /// Whether the window has no room left (records nothing).
    pub fn full(&self) -> bool {
        let spent = self.spent.lock().unwrap_or_else(|e| e.into_inner());
        spent.iter().filter(|t| t.elapsed() < self.window).count() >= self.cap
    }

    /// Records one call and returns `true`, or `false` when the window is full.
    pub fn try_spend(&self) -> bool {
        let mut spent = self.spent.lock().unwrap_or_else(|e| e.into_inner());
        while spent.front().is_some_and(|t| t.elapsed() >= self.window) {
            spent.pop_front();
        }
        if spent.len() >= self.cap {
            return false;
        }
        spent.push_back(Instant::now());
        true
    }

    /// Gives back the latest call recorded: it was not made after all.
    fn refund(&self) {
        let mut spent = self.spent.lock().unwrap_or_else(|e| e.into_inner());
        spent.pop_back();
    }
}

/// Solo and flex entries of a player (both `None` when unranked).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Ranks {
    pub solo: Option<RankedEntry>,
    pub flex: Option<RankedEntry>,
}

/// Caches and budget behind the details of a live game.
pub struct DetailsState {
    pub limits: DetailsLimits,
    budget: CallBudget,
    /// The part of `budget` keyless requests may use, all together: half.
    guest_budget: CallBudget,
    games: BoundedTtl<LiveDetails>,
    pub(super) ranks: BoundedTtl<Ranks>,
    pub(super) masteries: BoundedTtl<LiveMastery>,
    /// One entry per game being computed (see [`Flight`]).
    flights: Mutex<HashMap<u64, Arc<Flight>>>,
    /// One rank request per finished game at a time.
    rank_turns: Flights,
}

/// Single-flight: requests for the same game that overlap share one set of
/// Riot calls. The first takes the lock and computes; the others wait on it
/// and, finding a result newer than their arrival, return it as is.
#[derive(Default)]
struct Flight {
    result: tokio::sync::Mutex<Option<Computed>>,
}

struct Computed {
    at: Instant,
    /// Within the keyless budgets: not good enough for a key holder.
    by_guest: bool,
    details: LiveDetails,
}

impl DetailsState {
    pub fn new(limits: DetailsLimits) -> Self {
        Self {
            limits,
            budget: CallBudget::new(limits.window, limits.window_cap),
            guest_budget: CallBudget::new(limits.window, limits.window_cap / 2),
            games: BoundedTtl::new(DETAILS_TTL, MAX_CACHED_GAMES),
            ranks: BoundedTtl::new(RANK_TTL, MAX_CACHED_PLAYERS),
            masteries: BoundedTtl::new(MASTERY_TTL, MAX_CACHED_PLAYERS),
            flights: Mutex::new(HashMap::new()),
            rank_turns: Flights::default(),
        }
    }
}

/// Details are shared by every viewer of a game, puuids are not: each gets
/// those of its own `game` (same players, same order), where hidden players
/// have none but the viewer.
fn as_seen_in(game: &LiveGame, mut details: LiveDetails) -> LiveDetails {
    for (player, p) in details.players.iter_mut().zip(&game.participants) {
        player.puuid.clone_from(&p.puuid);
    }
    details
}

pub(super) fn mastery_key(puuid: &str, champion_id: u32) -> String {
    format!("{puuid}:{champion_id}")
}

fn ranks_of(dtos: &[crate::riot::client::RankedEntryDto]) -> Ranks {
    let entry = |queue: RankedQueue| {
        dtos.iter()
            .find(|d| RankedQueue::from_riot(&d.queue_type) == Some(queue))
            .map(|d| RankedEntry {
                queue,
                tier: d.tier.clone(),
                division: d.rank.clone(),
                lp: d.league_points,
                wins: d.wins,
                losses: d.losses,
            })
    };
    Ranks {
        solo: entry(RankedQueue::Solo),
        flex: entry(RankedQueue::Flex),
    }
}

/// Shared by the calls of one request.
pub(super) struct Spend<'a> {
    /// Calls made for this game, out of `per_game`.
    pub(super) game_calls: Arc<AtomicU32>,
    pub(super) per_game: u32,
    /// Set on a 429: no further call is made by this request.
    pub(super) stop: AtomicBool,
    pub(super) state: &'a DetailsState,
}

impl Spend<'_> {
    /// Takes one call from the game's and the window's budgets.
    pub(super) fn permit(&self) -> bool {
        if self.stop.load(Ordering::Relaxed) {
            return false;
        }
        let taken = self
            .game_calls
            .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |n| {
                (n < self.per_game).then_some(n + 1)
            });
        if taken.is_err() {
            return false;
        }
        let granted = match crate::guest::current() {
            // A keyless request out of Riot budget would only waste the
            // window's; it also stays within the keyless half of it.
            Some(g) => !g.riot.full() && self.spend_guest_share(),
            None => self.state.budget.try_spend(),
        };
        if !granted {
            // No call was made: the game keeps it for a later request.
            self.game_calls.fetch_sub(1, Ordering::Relaxed);
        }
        granted
    }

    fn spend_guest_share(&self) -> bool {
        if !self.state.guest_budget.try_spend() {
            return false;
        }
        let granted = self.state.budget.try_spend();
        if !granted {
            self.state.guest_budget.refund();
        }
        granted
    }

    pub(super) fn on_error(&self, e: &RiotError) {
        if matches!(e, RiotError::Http { status: 429, .. }) {
            self.stop.store(true, Ordering::Relaxed);
        }
    }
}

impl<R: LiveApi + PlayerApi> LiveService<R> {
    pub(super) async fn fetch_rank(&self, spend: &Spend<'_>, puuid: &str) {
        if self.details.ranks.get(puuid).is_some() || !spend.permit() {
            return;
        }
        match self.riot.ranked_by_puuid(puuid).await {
            Ok(dtos) => self
                .details
                .ranks
                .put(puuid.to_string(), Arc::new(ranks_of(&dtos))),
            Err(e) => {
                tracing::debug!("rang du joueur de la partie : {}", crate::error_chain(&e));
                spend.on_error(&e);
            }
        }
    }

    async fn fetch_mastery(&self, spend: &Spend<'_>, p: &LiveParticipant) {
        let key = mastery_key(&p.puuid, p.champion_id);
        if self.details.masteries.get(&key).is_some() || !spend.permit() {
            return;
        }
        match self.riot.mastery_of(&p.puuid, p.champion_id).await {
            Ok(m) => self.details.masteries.put(
                key,
                Arc::new(LiveMastery {
                    level: m.champion_level,
                    points: m.champion_points,
                }),
            ),
            // Never played this champion: « première partie dessus ».
            Err(RiotError::Http { status: 404, .. }) => self.details.masteries.put(
                key,
                Arc::new(LiveMastery {
                    level: 0,
                    points: 0,
                }),
            ),
            Err(e) => {
                tracing::debug!(
                    "maîtrise du joueur de la partie : {}",
                    crate::error_chain(&e)
                );
                spend.on_error(&e);
            }
        }
    }

    /// Ranks first, then masteries, each phase concurrent but bounded.
    async fn fetch_all(&self, spend: &Spend<'_>, players: &[&LiveParticipant]) {
        let n = self.details.limits.concurrency.max(1);
        stream::iter(players.iter())
            .for_each_concurrent(n, |p| self.fetch_rank(spend, &p.puuid))
            .await;
        stream::iter(players.iter())
            .for_each_concurrent(n, |p| self.fetch_mastery(spend, p))
            .await;
    }

    /// Current rank of the players of a finished game (`puuids` in the order
    /// of the stored summary): at most one ranked call each, same cache and
    /// window budget as the live game; what is missing makes it `partial`.
    pub async fn current_ranks(&self, match_id: &str, puuids: &[String]) -> MatchRanks {
        // A second opening waits, then finds everything in the cache.
        let _turn = self.details.rank_turns.turn(match_id).await;
        let spend = Spend {
            game_calls: Arc::default(),
            per_game: self.details.limits.per_game,
            stop: AtomicBool::new(false),
            state: &self.details,
        };
        // Bots have no account.
        let is_player = |p: &str| !p.is_empty() && p != "BOT";
        // Dix au plus : une partie d'Arena compte 16 à 18 joueurs.
        let players: Vec<&String> = puuids.iter().filter(|p| is_player(p)).take(10).collect();
        let n = self.details.limits.concurrency.max(1);
        let fetch = stream::iter(players).for_each_concurrent(n, |p| self.fetch_rank(&spend, p));
        if tokio::time::timeout(self.details.limits.deadline, fetch)
            .await
            .is_err()
        {
            tracing::debug!("rangs d'une partie terminée : délai dépassé");
        }
        let mut out = MatchRanks::default();
        for p in puuids {
            let known = self.details.ranks.get(p);
            out.partial |= known.is_none() && is_player(p);
            out.current_rank.push(known.map(|r| CurrentRank {
                solo: r.solo.clone(),
                flex: r.flex.clone(),
            }));
        }
        out
    }

    /// Rank and mastery of the player's live game, within the budget above.
    /// `NotInGame` when the player is not in a game; missing details are
    /// `None` and `partial` is set.
    pub async fn details(&self, puuid: &str) -> Result<LiveDetails, LiveError> {
        let game = self.game(puuid).await?;
        let game_key = game.game_id.to_string();
        if let Some(hit) = self.details.games.get(&game_key) {
            return Ok(as_seen_in(&game, (*hit).clone()));
        }
        let flight = {
            let mut flights = self
                .details
                .flights
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            flights.entry(game.game_id).or_default().clone()
        };
        let arrived = Instant::now();
        let mut slot = flight.result.lock().await;
        let guest = crate::guest::current().is_some();
        if let Some(shared) = slot.as_ref() {
            if shared.at >= arrived && (guest || !shared.by_guest) {
                return Ok(as_seen_in(&game, shared.details.clone()));
            }
        }
        let details = self.compute_details(&game).await;
        *slot = Some(Computed {
            at: Instant::now(),
            by_guest: guest,
            details: details.clone(),
        });
        self.details
            .flights
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&game.game_id);
        Ok(as_seen_in(&game, details))
    }

    async fn compute_details(&self, game: &LiveGame) -> LiveDetails {
        let game_key = game.game_id.to_string();
        let players: Vec<&LiveParticipant> = game
            .participants
            .iter()
            // No name shown in game: the player is hidden, never looked up.
            .filter(|p| !p.bot && !p.puuid.is_empty() && p.riot_id.is_some())
            .collect();
        let spend = Spend {
            game_calls: Arc::default(),
            per_game: self.details.limits.per_game,
            stop: AtomicBool::new(false),
            state: &self.details,
        };
        // Whatever finished is already cached when the deadline cuts the rest.
        let _ = tokio::time::timeout(
            self.details.limits.deadline,
            self.fetch_all(&spend, &players),
        )
        .await;

        let mut partial = false;
        let mut out = Vec::with_capacity(game.participants.len());
        let by_puuid: HashMap<&str, &LiveParticipant> =
            players.iter().map(|p| (p.puuid.as_str(), *p)).collect();
        for p in &game.participants {
            if !by_puuid.contains_key(p.puuid.as_str()) {
                out.push(LivePlayerDetail {
                    puuid: p.puuid.clone(),
                    solo: None,
                    flex: None,
                    mastery: None,
                });
                continue;
            }
            let ranks = self.details.ranks.get(&p.puuid);
            let mastery = self
                .details
                .masteries
                .get(&mastery_key(&p.puuid, p.champion_id));
            partial |= ranks.is_none() || mastery.is_none();
            out.push(LivePlayerDetail {
                puuid: p.puuid.clone(),
                solo: ranks.as_ref().and_then(|r| r.solo.clone()),
                flex: ranks.as_ref().and_then(|r| r.flex.clone()),
                mastery: mastery.map(|m| *m),
            });
        }
        let details = LiveDetails {
            game_id: game.game_id,
            players: out,
            partial,
        };
        if !partial {
            self.details.games.put(game_key, Arc::new(details.clone()));
        }
        details
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::riot::client::{
        Account, CurrentGameDto, CurrentParticipantDto, MasteryDto, RankedEntryDto, Summoner,
    };
    use std::sync::atomic::AtomicUsize;

    #[derive(Default)]
    struct Fake {
        ranked_calls: AtomicUsize,
        mastery_calls: AtomicUsize,
        /// The first player hides their name.
        unnamed: AtomicBool,
        /// Status every ranked call fails with, if any.
        ranked_status: Mutex<Option<u16>>,
        /// Players (puuid) who never played their champion.
        no_mastery: Mutex<Vec<String>>,
        /// Pause of every ranked call.
        delay: Mutex<Duration>,
    }

    fn http(status: u16) -> RiotError {
        RiotError::Http {
            status,
            retry_after: None,
        }
    }

    impl LiveApi for Arc<Fake> {
        async fn current_game(&self, _: &str) -> Result<CurrentGameDto, RiotError> {
            Ok(CurrentGameDto {
                game_id: 7,
                participants: (0..10)
                    .map(|i| CurrentParticipantDto {
                        champion_id: 100 + i,
                        team_id: if i < 5 { 100 } else { 200 },
                        puuid: Some(format!("p{i}")),
                        riot_id: (!self.unnamed.load(Ordering::Relaxed) || i != 0)
                            .then(|| format!("Joueur{i}#EUW")),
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
        async fn ranked_ids_since(&self, _: &str, _: i64) -> Result<Vec<String>, RiotError> {
            Ok(Vec::new())
        }
        async fn mastery_of(&self, puuid: &str, _: u32) -> Result<MasteryDto, RiotError> {
            self.mastery_calls.fetch_add(1, Ordering::Relaxed);
            if self.no_mastery.lock().unwrap().iter().any(|p| p == puuid) {
                return Err(http(404));
            }
            Ok(MasteryDto {
                champion_level: 5,
                champion_points: 12_345,
            })
        }
    }

    impl PlayerApi for Arc<Fake> {
        async fn account_by_riot_id(&self, _: &str, _: &str) -> Result<Account, RiotError> {
            Err(http(404))
        }
        async fn summoner_by_puuid(&self, _: &str) -> Result<Summoner, RiotError> {
            Err(http(404))
        }
        async fn ranked_by_puuid(&self, _: &str) -> Result<Vec<RankedEntryDto>, RiotError> {
            self.ranked_calls.fetch_add(1, Ordering::Relaxed);
            let delay = *self.delay.lock().unwrap();
            tokio::time::sleep(delay).await;
            if let Some(s) = *self.ranked_status.lock().unwrap() {
                return Err(http(s));
            }
            Ok(vec![RankedEntryDto {
                queue_type: "RANKED_SOLO_5x5".into(),
                tier: "GOLD".into(),
                rank: "II".into(),
                league_points: 40,
                wins: 10,
                losses: 8,
            }])
        }
        async fn recent_match_ids(
            &self,
            _: &str,
            _: u32,
            _: u32,
            _: Option<u32>,
        ) -> Result<Vec<String>, RiotError> {
            Err(http(404))
        }
        async fn match_by_id(&self, _: &str) -> Result<serde_json::Value, RiotError> {
            Err(http(404))
        }
    }

    fn service(limits: DetailsLimits) -> (LiveService<Arc<Fake>>, Arc<Fake>) {
        let fake = Arc::new(Fake::default());
        (
            LiveService::with_limits(fake.clone(), Duration::from_secs(60), limits),
            fake,
        )
    }

    fn limits() -> DetailsLimits {
        DetailsLimits {
            concurrency: 1,
            ..DetailsLimits::default()
        }
    }

    fn total(f: &Fake) -> usize {
        f.ranked_calls.load(Ordering::Relaxed) + f.mastery_calls.load(Ordering::Relaxed)
    }

    fn finished() -> Vec<String> {
        (0..9)
            .map(|i| format!("p{i}"))
            .chain(["BOT".to_string()])
            .collect()
    }

    #[tokio::test]
    async fn ranks_of_a_finished_game_cost_one_call_per_player_once() {
        let (svc, fake) = service(DetailsLimits {
            concurrency: 4,
            ..DetailsLimits::default()
        });
        *fake.delay.lock().unwrap() = Duration::from_millis(30);
        let ids = finished();
        let (a, b) = tokio::join!(svc.current_ranks("M1", &ids), svc.current_ranks("M1", &ids));
        let again = svc.current_ranks("M1", &ids).await;
        assert_eq!((&a, &a), (&b, &again));
        assert!(!a.partial);
        assert_eq!(a.current_rank.len(), 10);
        assert_eq!(
            a.current_rank[3]
                .as_ref()
                .unwrap()
                .solo
                .as_ref()
                .unwrap()
                .tier,
            "GOLD"
        );
        assert_eq!(a.current_rank[3].as_ref().unwrap().flex, None);
        assert_eq!(a.current_rank[9], None, "a bot is not asked");
        assert_eq!(total(&fake), 9);
    }

    #[tokio::test]
    async fn ranks_of_a_finished_game_stop_at_the_budget_and_at_a_429() {
        let (svc, fake) = service(DetailsLimits {
            window_cap: 4,
            ..limits()
        });
        let r = svc.current_ranks("M1", &finished()).await;
        assert!(r.partial);
        assert_eq!(r.current_rank.iter().flatten().count(), 4);
        assert_eq!(total(&fake), 4);

        let (svc, fake) = service(limits());
        *fake.ranked_status.lock().unwrap() = Some(429);
        let r = svc.current_ranks("M1", &finished()).await;
        assert!(r.partial);
        assert_eq!(total(&fake), 1);
    }

    #[tokio::test]
    async fn an_arena_game_asks_at_most_ten_ranks() {
        let (svc, fake) = service(limits());
        let ids: Vec<String> = (0..16).map(|i| format!("p{i}")).collect();
        let r = svc.current_ranks("M16", &ids).await;
        assert_eq!(total(&fake), 10);
        assert!(r.partial);
        assert_eq!(r.current_rank.len(), 16);
    }

    #[tokio::test]
    async fn a_full_game_costs_twenty_calls_then_nothing() {
        let (svc, fake) = service(limits());
        let d = svc.details("p0").await.unwrap();
        assert!(!d.partial);
        assert_eq!(d.players.len(), 11, "ten players and a bot");
        assert_eq!(total(&fake), 20, "10 ranks + 10 masteries, the bot is free");
        assert_eq!(d.players[3].solo.as_ref().unwrap().tier, "GOLD");
        assert_eq!(
            d.players[3].mastery,
            Some(LiveMastery {
                level: 5,
                points: 12_345
            })
        );
        let bot = d.players.last().unwrap();
        assert_eq!((bot.solo.clone(), bot.mastery), (None, None));
        // Same game again: the whole answer is cached.
        let again = svc.details("p0").await.unwrap();
        assert_eq!(again, d);
        assert_eq!(total(&fake), 20);
    }

    #[tokio::test]
    async fn overlapping_requests_for_one_game_share_one_set_of_calls() {
        let (svc, fake) = service(DetailsLimits {
            concurrency: 4,
            ..DetailsLimits::default()
        });
        *fake.delay.lock().unwrap() = Duration::from_millis(30);
        let (a, b, c) = tokio::join!(svc.details("p0"), svc.details("p1"), svc.details("p2"));
        let (a, b, c) = (a.unwrap(), b.unwrap(), c.unwrap());
        assert_eq!(a, b);
        assert_eq!(b, c);
        assert!(!a.partial);
        assert_eq!(total(&fake), 20, "one set of calls, not three");
    }

    #[tokio::test]
    async fn never_played_champion_is_zero_points_not_an_error() {
        let (svc, fake) = service(limits());
        fake.no_mastery.lock().unwrap().push("p4".into());
        let d = svc.details("p0").await.unwrap();
        assert!(!d.partial);
        assert_eq!(
            d.players[4].mastery,
            Some(LiveMastery {
                level: 0,
                points: 0
            })
        );
    }

    #[tokio::test]
    async fn the_window_cap_limits_calls_and_ranks_come_first() {
        let (svc, fake) = service(DetailsLimits {
            window_cap: 12,
            ..limits()
        });
        let d = svc.details("p0").await.unwrap();
        assert!(d.partial);
        assert_eq!(total(&fake), 12);
        assert_eq!(fake.ranked_calls.load(Ordering::Relaxed), 10, "ranks first");
        assert_eq!(fake.mastery_calls.load(Ordering::Relaxed), 2);
        assert!(d.players[0].solo.is_some());
        // The budget is spent: another viewer of a new game gets nothing more.
        let again = svc.details("p0").await.unwrap();
        assert!(again.partial);
        assert_eq!(total(&fake), 12, "no call beyond the window cap");
    }

    #[tokio::test]
    async fn a_retry_only_pays_for_what_is_missing() {
        let (svc, fake) = service(DetailsLimits {
            window: Duration::from_millis(60),
            window_cap: 12,
            ..limits()
        });
        assert!(svc.details("p0").await.unwrap().partial);
        tokio::time::sleep(Duration::from_millis(90)).await;
        let d = svc.details("p0").await.unwrap();
        assert!(!d.partial);
        // 10 ranks + 10 masteries in all: nothing fetched twice.
        assert_eq!(total(&fake), 20);
    }

    #[tokio::test]
    async fn a_game_never_exceeds_its_call_budget() {
        let (svc, fake) = service(DetailsLimits {
            per_game: 7,
            ..limits()
        });
        let d = svc.details("p0").await.unwrap();
        assert!(d.partial);
        assert_eq!(total(&fake), 7);
    }

    #[tokio::test]
    async fn a_429_stops_the_remaining_calls() {
        let (svc, fake) = service(limits());
        *fake.ranked_status.lock().unwrap() = Some(429);
        let d = svc.details("p0").await.unwrap();
        assert!(d.partial);
        assert_eq!(total(&fake), 1, "one call, then the request stops");
    }

    #[tokio::test]
    async fn a_slow_riot_ends_with_a_partial_answer() {
        let (svc, fake) = service(DetailsLimits {
            deadline: Duration::from_millis(30),
            ..limits()
        });
        *fake.delay.lock().unwrap() = Duration::from_millis(200);
        let d = svc.details("p0").await.unwrap();
        assert!(d.partial);
        assert_eq!(d.players.len(), 11);
    }

    #[test]
    fn budget_window_slides() {
        let b = CallBudget::new(Duration::from_millis(40), 2);
        assert!(b.try_spend() && b.try_spend());
        assert!(!b.try_spend());
        std::thread::sleep(Duration::from_millis(60));
        assert!(b.try_spend());
    }

    /// Streamer mode: spectator may still give a puuid; it is not used.
    #[tokio::test]
    async fn a_player_without_a_name_is_never_looked_up() {
        let (svc, fake) = service(limits());
        fake.unnamed.store(true, Ordering::Relaxed);
        let details = svc.details("me").await.unwrap();
        assert_eq!(total(&fake), 18);
        assert_eq!(details.players[0].solo, None);
        assert_eq!(details.players[0].mastery, None);
        assert!(!details.partial);
    }
    fn guests() -> Arc<crate::guest::Guests> {
        Arc::new(crate::guest::Guests::new(crate::config::AnonLimits {
            riot_per_2min: 1000,
            ..Default::default()
        }))
    }

    #[tokio::test]
    async fn keyless_callers_take_half_of_the_window_at_most() {
        let (svc, fake) = service(limits());
        let ids: Vec<String> = (0..10).map(|i| format!("a{i}")).collect();
        let more: Vec<String> = (0..10).map(|i| format!("b{i}")).collect();
        let last: Vec<String> = (0..10).map(|i| format!("c{i}")).collect();
        let anonymous = guests();
        crate::guest::scope(anonymous.clone(), async {
            svc.current_ranks("M1", &ids).await;
            svc.current_ranks("M2", &more).await;
            svc.current_ranks("M3", &last).await;
        })
        .await;
        assert_eq!(total(&fake), DETAILS_WINDOW_CAP / 2);
        // The other half is still there for key holders.
        assert!(!svc.current_ranks("M3", &last).await.partial);
        assert_eq!(total(&fake), DETAILS_WINDOW_CAP / 2 + 10);
    }

    #[tokio::test]
    async fn a_hidden_puuid_is_only_given_back_to_who_asked_with_it() {
        let (svc, fake) = service(limits());
        fake.unnamed.store(true, Ordering::Relaxed);
        // The hidden player asks first: the shared answer must not keep it.
        let own = svc.details("p0").await.unwrap();
        assert_eq!(own.players[0].puuid, "p0");
        let other = svc.details("p1").await.unwrap();
        assert_eq!(other.players[0].puuid, "");
        assert_eq!(other.players[1].puuid, "p1");
        assert_eq!(svc.game("p1").await.unwrap().participants[0].puuid, "");
        assert_eq!(svc.game("p0").await.unwrap().participants[0].puuid, "p0");
        assert_eq!(svc.details("p0").await.unwrap().players[0].puuid, "p0");
    }

    #[tokio::test]
    async fn a_key_holder_does_not_take_a_keyless_answer_computed_meanwhile() {
        let (svc, fake) = service(limits());
        *fake.delay.lock().unwrap() = Duration::from_millis(5);
        let anonymous = Arc::new(crate::guest::Guests::new(Default::default()));
        // No Riot budget at all for the keyless request: it gets nothing.
        let (keyless, keyed) = tokio::join!(
            crate::guest::scope(anonymous, svc.details("p0")),
            svc.details("p1")
        );
        assert!(keyless.unwrap().partial);
        assert!(!keyed.unwrap().partial);
    }
}
