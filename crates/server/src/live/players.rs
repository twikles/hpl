//! Current rank of the players of a finished game
//! (`GET /v1/matches/{id}/ranks`).
//!
//! Source (community OpenAPI schema, github.com/MingweiSamuel/riotapi-schema):
//! `GET /lol/league/v4/entries/by-puuid/{encryptedPUUID}`.
//!
//! Quota budget, written as constants and tested:
//! - at most 10 calls for one game;
//! - at most [`DETAILS_WINDOW_CAP`] calls per [`DETAILS_WINDOW`] over all games,
//!   so these calls never take more than a bounded share of the interactive
//!   budget that profile requests also use;
//! - keyless requests take at most half of that window;
//! - a rank is cached for 10 minutes: a retry only pays for what is missing;
//! - a 429 stops the remaining calls of that request, and the answer is
//!   marked `partial` instead of failing.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use futures_util::stream::{self, StreamExt};
use hpl_shared::{CurrentRank, MatchRanks, RankedEntry, RankedQueue};

use super::cache::BoundedTtl;
use super::LiveService;
use crate::flights::Flights;
use crate::riot::client::{LiveApi, PlayerApi, RiotError};

/// Riot calls for these ranks, all games together, per window.
pub const DETAILS_WINDOW: Duration = Duration::from_secs(120);
pub const DETAILS_WINDOW_CAP: usize = 40;
/// Concurrent calls (the shared limiter paces them anyway).
pub const DETAILS_CONCURRENCY: usize = 4;
/// A request gives up waiting after this long and answers what it has.
pub const DETAILS_DEADLINE: Duration = Duration::from_secs(12);
pub const RANK_TTL: Duration = Duration::from_secs(10 * 60);
/// Cap on the rank cache (oldest entries go first).
pub const MAX_CACHED_PLAYERS: usize = 2048;

#[derive(Clone, Copy, Debug)]
pub struct DetailsLimits {
    pub window: Duration,
    pub window_cap: usize,
    pub concurrency: usize,
    pub deadline: Duration,
}

impl Default for DetailsLimits {
    fn default() -> Self {
        Self {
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

/// Cache and budget behind the ranks.
pub struct DetailsState {
    pub limits: DetailsLimits,
    budget: CallBudget,
    /// The part of `budget` keyless requests may use, all together: half.
    guest_budget: CallBudget,
    pub(super) ranks: BoundedTtl<Ranks>,
    /// One rank request per finished game at a time.
    rank_turns: Flights,
}

impl DetailsState {
    pub fn new(limits: DetailsLimits) -> Self {
        Self {
            limits,
            budget: CallBudget::new(limits.window, limits.window_cap),
            guest_budget: CallBudget::new(limits.window, limits.window_cap / 2),
            ranks: BoundedTtl::new(RANK_TTL, MAX_CACHED_PLAYERS),
            rank_turns: Flights::default(),
        }
    }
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
    /// Set on a 429: no further call is made by this request.
    pub(super) stop: AtomicBool,
    pub(super) state: &'a DetailsState,
}

impl Spend<'_> {
    /// Takes one call from the window's budget.
    pub(super) fn permit(&self) -> bool {
        if self.stop.load(Ordering::Relaxed) {
            return false;
        }
        match crate::guest::current() {
            // A keyless request out of Riot budget would only waste the
            // window's; it also stays within the keyless half of it.
            Some(g) => !g.riot.full() && self.spend_guest_share(),
            None => self.state.budget.try_spend(),
        }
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

    /// Current rank of the players of a finished game (`puuids` in the order
    /// of the stored summary): at most one ranked call each, within the cache
    /// and the window budget; what is missing makes it `partial`.
    pub async fn current_ranks(&self, match_id: &str, puuids: &[String]) -> MatchRanks {
        // A second opening waits, then finds everything in the cache.
        let _turn = self.details.rank_turns.turn(match_id).await;
        let spend = Spend {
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
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::riot::client::{Account, CurrentGameDto, RankedEntryDto, Summoner};
    use std::sync::atomic::AtomicUsize;

    #[derive(Default)]
    struct Fake {
        ranked_calls: AtomicUsize,
        /// Status every ranked call fails with, if any.
        ranked_status: Mutex<Option<u16>>,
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
            Err(http(404))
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
        f.ranked_calls.load(Ordering::Relaxed)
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
    async fn a_slow_riot_ends_with_a_partial_answer() {
        let (svc, fake) = service(DetailsLimits {
            deadline: Duration::from_millis(30),
            ..limits()
        });
        *fake.delay.lock().unwrap() = Duration::from_millis(200);
        let r = svc.current_ranks("M1", &finished()).await;
        assert!(r.partial);
        assert_eq!(r.current_rank.len(), 10);
    }

    #[test]
    fn budget_window_slides() {
        let b = CallBudget::new(Duration::from_millis(40), 2);
        assert!(b.try_spend() && b.try_spend());
        assert!(!b.try_spend());
        std::thread::sleep(Duration::from_millis(60));
        assert!(b.try_spend());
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
}
