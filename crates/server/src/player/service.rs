//! Profile, history and LP curve of any player, from the Riot API through
//! this server (the app never holds the Riot key).
//!
//! Every Riot call goes through the shared rate limiter; the client given to
//! [`PlayerService`] should use [`Priority::Interactive`](crate::riot::rate_limiter::Priority)
//! so a player's request goes ahead of the crawler. Short TTL caches protect
//! the quota when the app asks for the same player again.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use futures_util::future::{try_join_all, BoxFuture};
use hpl_shared::{
    ChampionMastery, ChampionSummary, EarlyDeaths, HistoryPage, LpHistory, LpPoint, MatchSummary,
    MatchTimeline, PlayerPerformance, PlayerProfile, RankedEntry, RankedQueue, RecentForm,
    HISTORY_PAGE_DEFAULT, HISTORY_PAGE_MAX,
};
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;

use super::lp_match::lp_games;
use super::parse::parse_match;
use super::performance::performance;
use super::score::{average, score_match};
use crate::db::summaries::is_custom;
use crate::db::{DbError, Repo};
use crate::flights::Flights;
use crate::player::early::{EarlyFill, EarlyState};
use crate::player::timeline::parse_timeline;
use crate::riot::client::{MasteryListApi, PlayerApi, RankedEntryDto, RiotError, TimelineApi};

pub const PROFILE_TTL: Duration = Duration::from_secs(2 * 60);
pub const HISTORY_TTL: Duration = Duration::from_secs(2 * 60);
/// Youngest cached history page that an `expect`ed game missing from it may
/// bypass: at most one more id-list call per page and per this delay.
pub const HISTORY_REFRESH_MIN: Duration = Duration::from_secs(20);
pub const PERFORMANCE_TTL: Duration = Duration::from_secs(60);
/// Most recent stored summaries looked at to find a player's games.
pub const PERFORMANCE_SCAN: usize = 5_000;
/// Games counted by default / at most.
pub const PERFORMANCE_DEFAULT: u32 = 30;
pub const PERFORMANCE_MAX: u32 = 100;
/// An unchanged LP snapshot is not stored twice within this window.
pub const LP_DEDUPE_MS: i64 = 10 * 60_000;
/// Background LP refresh period, and how long a viewed player stays in it.
pub const LP_REFRESH_EVERY: Duration = Duration::from_secs(30 * 60);
pub const LP_TRACK_FOR_MS: i64 = 7 * 86_400_000;
/// Summaries deleted per statement by the purge (the DB lock is released
/// between batches).
pub const PRUNE_BATCH: usize = 200;
/// Least time between two forced readings of one player.
pub const REFRESH_MIN: Duration = Duration::from_secs(60);
/// A viewed player's champion mastery is kept this long.
pub const MASTERY_TTL: Duration = Duration::from_secs(30 * 60);
/// Champions listed on the profile.
/// Stored summaries looked at to attribute LP changes.
const LP_SCAN: usize = 5_000;
const TOP_CHAMPIONS: usize = 5;
const CUSTOMS_MAX: usize = 10_000;

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

#[derive(Debug, thiserror::Error)]
pub enum PlayerError {
    #[error("actualisation trop rapprochée")]
    TooSoon,
    #[error("joueur introuvable")]
    NotFound,
    #[error("quota Riot atteint")]
    RateLimited,
    #[error("riot: {0}")]
    Riot(RiotError),
    #[error(transparent)]
    Db(#[from] DbError),
    #[error("tache interrompue: {0}")]
    Join(#[from] tokio::task::JoinError),
}

/// Runs a synchronous `Repo` access off the async workers.
pub(super) async fn blocking<T, F>(repo: &Arc<Repo>, f: F) -> Result<T, PlayerError>
where
    T: Send + 'static,
    F: FnOnce(&Repo) -> Result<T, DbError> + Send + 'static,
{
    let repo = repo.clone();
    Ok(tokio::task::spawn_blocking(move || f(&repo)).await??)
}

impl From<RiotError> for PlayerError {
    fn from(e: RiotError) -> Self {
        match e {
            RiotError::Http { status: 429, .. } => PlayerError::RateLimited,
            e => PlayerError::Riot(e),
        }
    }
}

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

struct Ttl<K, V> {
    ttl: Duration,
    map: Mutex<HashMap<K, (Instant, V)>>,
}

impl<K: std::hash::Hash + Eq, V: Clone> Ttl<K, V> {
    fn new(ttl: Duration) -> Self {
        Self {
            ttl,
            map: Mutex::new(HashMap::new()),
        }
    }
    fn get(&self, k: &K) -> Option<V> {
        let map = self.map.lock().unwrap_or_else(|e| e.into_inner());
        map.get(k)
            .filter(|(at, _)| at.elapsed() < self.ttl)
            .map(|(_, v)| v.clone())
    }
    /// The live entry and its age.
    fn get_aged(&self, k: &K) -> Option<(Duration, V)> {
        let map = self.map.lock().unwrap_or_else(|e| e.into_inner());
        map.get(k)
            .map(|(at, v)| (at.elapsed(), v.clone()))
            .filter(|(age, _)| *age < self.ttl)
    }
    /// Takes the key for a whole `ttl`; `false` when already taken.
    fn claim(&self, k: K, v: V) -> bool {
        let mut map = self.map.lock().unwrap_or_else(|e| e.into_inner());
        map.retain(|_, (at, _)| at.elapsed() < self.ttl);
        if map.contains_key(&k) {
            return false;
        }
        map.insert(k, (Instant::now(), v));
        true
    }
    fn forget(&self, matches: impl Fn(&K) -> bool) {
        let mut map = self.map.lock().unwrap_or_else(|e| e.into_inner());
        map.retain(|k, _| !matches(k));
    }
    fn put(&self, k: K, v: V) {
        let mut map = self.map.lock().unwrap_or_else(|e| e.into_inner());
        map.retain(|_, (at, _)| at.elapsed() < self.ttl);
        map.insert(k, (Instant::now(), v));
    }
}

fn entry(dto: &RankedEntryDto) -> Option<RankedEntry> {
    Some(RankedEntry {
        queue: RankedQueue::from_riot(&dto.queue_type)?,
        tier: dto.tier.clone(),
        division: dto.rank.clone(),
        lp: dto.league_points,
        wins: dto.wins,
        losses: dto.losses,
    })
}

fn find(entries: &[RankedEntryDto], queue: RankedQueue) -> Option<RankedEntry> {
    entries.iter().filter_map(entry).find(|e| e.queue == queue)
}

fn lp_point(e: &RankedEntry, at: i64) -> LpPoint {
    LpPoint {
        at,
        tier: e.tier.clone(),
        division: e.division.clone(),
        lp: e.lp,
        wins: e.wins,
        losses: e.losses,
    }
}

fn profile_key(game_name: &str, tag_line: &str) -> String {
    format!("{}#{}", game_name.to_lowercase(), tag_line.to_lowercase())
}

/// Top champions (most games, then most wins) and form over `matches`,
/// remakes left out.
pub fn summarize(puuid: &str, matches: &[MatchSummary]) -> (Vec<ChampionSummary>, RecentForm) {
    let mut form = RecentForm::default();
    let mut champs: Vec<ChampionSummary> = Vec::new();
    for m in matches.iter().filter(|m| !m.remake) {
        let Some(p) = m.participant(puuid) else {
            continue;
        };
        form.games += 1;
        form.wins += u32::from(p.win);
        let c = match champs.iter_mut().find(|c| c.champion_id == p.champion_id) {
            Some(c) => c,
            None => {
                champs.push(ChampionSummary {
                    champion_id: p.champion_id,
                    champion_name: p.champion_name.clone(),
                    games: 0,
                    wins: 0,
                    kills: 0,
                    deaths: 0,
                    assists: 0,
                });
                champs.last_mut().expect("just pushed")
            }
        };
        c.games += 1;
        c.wins += u32::from(p.win);
        c.kills += p.kills;
        c.deaths += p.deaths;
        c.assists += p.assists;
    }
    // Stable: equal champions keep the order of their most recent game.
    champs.sort_by(|a, b| b.games.cmp(&a.games).then(b.wins.cmp(&a.wins)));
    champs.truncate(TOP_CHAMPIONS);
    (champs, form)
}

/// The routes' view of the service (object-safe, so the router is not generic).
pub trait PlayerQueries: Send + Sync {
    fn profile<'a>(
        &'a self,
        game_name: &'a str,
        tag_line: &'a str,
    ) -> BoxFuture<'a, Result<PlayerProfile, PlayerError>>;
    /// The profile read again from Riot, at most once per [`REFRESH_MIN`].
    fn refresh_profile<'a>(
        &'a self,
        game_name: &'a str,
        tag_line: &'a str,
    ) -> BoxFuture<'a, Result<PlayerProfile, PlayerError>>;
    /// Champion mastery of a viewed player.
    fn mastery<'a>(
        &'a self,
        puuid: &'a str,
    ) -> BoxFuture<'a, Result<Vec<ChampionMastery>, PlayerError>>;
    fn history<'a>(
        &'a self,
        puuid: &'a str,
        start: u32,
        count: u32,
        queue: Option<u32>,
        expect: Option<u64>,
    ) -> BoxFuture<'a, Result<HistoryPage, PlayerError>>;
    fn lp(&self, puuid: &str) -> Result<LpHistory, PlayerError>;
    /// Champions and roles over the player's stored matches (synchronous:
    /// the route calls it inside `spawn_blocking`).
    fn performance(
        &self,
        puuid: &str,
        queue: Option<u32>,
        count: u32,
    ) -> Result<PlayerPerformance, PlayerError>;
    fn match_timeline<'a>(
        &'a self,
        match_id: &'a str,
    ) -> BoxFuture<'a, Result<MatchTimeline, PlayerError>>;
    /// Deaths before ten minutes on those games (synchronous, no Riot call).
    fn early_deaths(&self, puuid: &str, ids: &[String]) -> Result<EarlyDeaths, PlayerError>;
}

pub struct PlayerService<R> {
    riot: R,
    repo: Arc<Repo>,
    profiles: Ttl<String, PlayerProfile>,
    histories: Ttl<(String, u32, u32, Option<u32>), HistoryPage>,
    performances: Ttl<(String, Option<u32>, u32), PlayerPerformance>,
    /// One timeline request per game at a time.
    timeline_turns: Flights,
    /// Timelines still to read for the early deaths.
    early: Arc<EarlyState>,
    refreshed: Ttl<String, ()>,
    /// Ids seen to be custom games: nothing else is kept, not to ask again.
    customs: Mutex<HashSet<String>>,
    masteries: Ttl<String, Vec<ChampionMastery>>,
}

impl<R: PlayerApi + MasteryListApi> PlayerService<R> {
    /// One Riot call per player and per [`MASTERY_TTL`]; nothing for an erased
    /// player.
    pub async fn mastery(&self, puuid: &str) -> Result<Vec<ChampionMastery>, PlayerError> {
        let who = puuid.to_string();
        if blocking(&self.repo, move |r| r.any_forgotten(&[&who])).await? {
            return Err(PlayerError::NotFound);
        }
        let key = puuid.to_string();
        if let Some(hit) = self.masteries.get(&key) {
            return Ok(hit);
        }
        let found = match self.riot.masteries(puuid).await {
            Ok(list) => list,
            Err(RiotError::Http {
                status: 400 | 404, ..
            }) => return Err(PlayerError::NotFound),
            Err(e) => return Err(e.into()),
        };
        self.masteries.put(key, found.clone());
        Ok(found)
    }
}

impl<R: PlayerApi + TimelineApi> PlayerService<R> {
    /// Timeline of a stored game: one Riot call the first time it is opened,
    /// then from the database. A game that is not stored costs nothing.
    pub async fn timeline(&self, match_id: &str) -> Result<MatchTimeline, PlayerError> {
        let id = match_id.to_string();
        let summary = blocking(&self.repo, move |r| r.match_summary(&id))
            .await?
            .ok_or(PlayerError::NotFound)?;
        let _turn = self.timeline_turns.turn(match_id).await;
        let id = match_id.to_string();
        if let Some(stored) = blocking(&self.repo, move |r| r.match_timeline(&id)).await? {
            return stored.ok_or(PlayerError::NotFound);
        }
        // Only an absence (404) is remembered: a 429, a 5xx or a body that
        // cannot be read is asked again.
        let timeline = match self.riot.match_timeline(match_id).await {
            Ok(body) => Some(parse_timeline(&body, &summary).ok_or(PlayerError::NotFound)?),
            Err(RiotError::Http { status: 404, .. }) => None,
            Err(e) => return Err(e.into()),
        };
        let (id, stored) = (match_id.to_string(), timeline.clone());
        blocking(&self.repo, move |r| {
            r.put_match_timeline(&id, stored.as_ref())
        })
        .await?;
        timeline.ok_or(PlayerError::NotFound)
    }
}

impl<R: PlayerApi> PlayerService<R> {
    pub fn new(riot: R, repo: Arc<Repo>) -> Self {
        Self {
            riot,
            repo,
            profiles: Ttl::new(PROFILE_TTL),
            histories: Ttl::new(HISTORY_TTL),
            performances: Ttl::new(PERFORMANCE_TTL),
            timeline_turns: Flights::default(),
            early: Arc::default(),
            refreshed: Ttl::new(REFRESH_MIN),
            customs: Mutex::default(),
            masteries: Ttl::new(MASTERY_TTL),
        }
    }

    /// The background reading to run with `run_early_fill`.
    pub fn early_fill(&self) -> EarlyFill {
        EarlyFill::new(self.early.clone(), self.repo.clone())
    }

    /// One match, from the store or from Riot (then stored). `None` when Riot
    /// no longer has it, the body is unreadable or the game is a custom one.
    async fn match_summary(&self, id: &str) -> Result<Option<MatchSummary>, PlayerError> {
        let key = id.to_string();
        if let Some(m) = blocking(&self.repo, move |r| r.match_summary(&key)).await? {
            return Ok(Some(m));
        }
        if lock(&self.customs).contains(id) {
            return Ok(None);
        }
        let body = match self.riot.match_by_id(id).await {
            Ok(b) => b,
            Err(RiotError::Http { status: 404, .. }) => return Ok(None),
            Err(e) => return Err(e.into()),
        };
        let Some(m) = parse_match(&body) else {
            tracing::warn!("match {id} illisible");
            return Ok(None);
        };
        if is_custom(m.queue_id) {
            let mut customs = lock(&self.customs);
            if customs.len() >= CUSTOMS_MAX {
                customs.clear();
            }
            customs.insert(id.to_string());
            return Ok(None);
        }
        let stored = m.clone();
        blocking(&self.repo, move |r| r.put_match_summary(&stored)).await?;
        Ok(Some(m))
    }

    /// `count` (at most [`HISTORY_PAGE_MAX`]) games from `start`, newest first;
    /// only those of `queue` when given (filtered by Riot, same cost).
    pub async fn history(
        &self,
        puuid: &str,
        start: u32,
        count: u32,
        queue: Option<u32>,
    ) -> Result<HistoryPage, PlayerError> {
        self.history_expecting(puuid, start, count, queue, None)
            .await
    }

    /// Like [`history`](Self::history), for a caller that knows the game
    /// `expect` (the end of its match id) just ended: a cached page without it
    /// is fetched again once older than [`HISTORY_REFRESH_MIN`].
    pub async fn history_expecting(
        &self,
        puuid: &str,
        start: u32,
        count: u32,
        queue: Option<u32>,
        expect: Option<u64>,
    ) -> Result<HistoryPage, PlayerError> {
        let count = count.clamp(1, HISTORY_PAGE_MAX);
        let key = (puuid.to_string(), start, count, queue);
        if let Some((age, hit)) = self.histories.get_aged(&key) {
            let has_it = expect.is_none_or(|game| {
                let end = format!("_{game}");
                hit.matches.iter().any(|m| m.match_id.ends_with(&end))
            });
            if has_it || age < HISTORY_REFRESH_MIN {
                return Ok(hit);
            }
        }
        let ids = match self.riot.recent_match_ids(puuid, start, count, queue).await {
            Ok(ids) => ids,
            Err(RiotError::Http {
                status: 400 | 404, ..
            }) => return Err(PlayerError::NotFound),
            Err(e) => return Err(e.into()),
        };
        // Missing matches are fetched together; the rate limiter paces them.
        // The first error (e.g. a 429) ends the page at once instead of
        // waiting for the other fetches, which the limiter's pause would block.
        let fetched = try_join_all(ids.iter().map(|id| self.match_summary(id))).await?;
        let matches: Vec<MatchSummary> = fetched.into_iter().flatten().collect();
        // Computed from the stored summaries: no extra Riot call.
        let scores = matches.iter().filter_map(score_match).collect();
        let average = average(puuid, &matches);
        let page = HistoryPage {
            puuid: puuid.to_string(),
            start,
            has_more: ids.len() as u32 == count,
            matches,
            scores,
            average,
        };
        self.histories.put(key, page.clone());
        Ok(page)
    }

    pub async fn profile(
        &self,
        game_name: &str,
        tag_line: &str,
    ) -> Result<PlayerProfile, PlayerError> {
        let key = profile_key(game_name, tag_line);
        if let Some(hit) = self.profiles.get(&key) {
            return Ok(hit);
        }
        self.read_profile(key, game_name, tag_line, false).await
    }

    /// Like [`profile`](Self::profile) but from Riot, rank and games included.
    /// Refused within [`REFRESH_MIN`] of the last reading or attempt.
    pub async fn refresh_profile(
        &self,
        game_name: &str,
        tag_line: &str,
    ) -> Result<PlayerProfile, PlayerError> {
        let key = profile_key(game_name, tag_line);
        let fresh = self
            .profiles
            .get_aged(&key)
            .is_some_and(|(age, _)| age < REFRESH_MIN);
        if fresh || !self.refreshed.claim(key.clone(), ()) {
            return Err(PlayerError::TooSoon);
        }
        self.read_profile(key, game_name, tag_line, true).await
    }

    async fn read_profile(
        &self,
        key: String,
        game_name: &str,
        tag_line: &str,
        forced: bool,
    ) -> Result<PlayerProfile, PlayerError> {
        let account = match self.riot.account_by_riot_id(game_name, tag_line).await {
            Ok(a) => a,
            Err(RiotError::Http {
                status: 400 | 404, ..
            }) => return Err(PlayerError::NotFound),
            Err(e) => return Err(e.into()),
        };
        let puuid = account.puuid.as_str();
        if forced {
            self.histories.forget(|k| k.0 == puuid);
            self.performances.forget(|k| k.0 == puuid);
        }
        let (summoner, ranked, page) = tokio::join!(
            self.riot.summoner_by_puuid(puuid),
            self.riot.ranked_by_puuid(puuid),
            self.history(puuid, 0, HISTORY_PAGE_DEFAULT, None),
        );
        let summoner = match summoner {
            Ok(s) => s,
            // An account that never played League has no summoner.
            Err(RiotError::Http { status: 404, .. }) => return Err(PlayerError::NotFound),
            Err(e) => return Err(e.into()),
        };
        let ranked = ranked?;
        let page = page?;
        let (top_champions, recent) = summarize(puuid, &page.matches);
        let solo = find(&ranked, RankedQueue::Solo);
        let now = now_ms();
        let point = solo.as_ref().map(|s| lp_point(s, now));
        let who = account.puuid.clone();
        // A keyless request adds only a few players a day to the tracking,
        // which costs Riot calls for a week each.
        let guest = crate::guest::current();
        blocking(&self.repo, move |r| {
            if let Some(g) = guest {
                let known = r.tracked_since(now - LP_TRACK_FOR_MS)?.contains(&who);
                if !known && !g.tracking.try_spend() {
                    return Ok(());
                }
            }
            if let Some(p) = &point {
                r.record_lp(&who, p, LP_DEDUPE_MS)?;
            }
            r.touch_tracked(&who, now)
        })
        .await?;
        let profile = PlayerProfile {
            puuid: account.puuid.clone(),
            game_name: account.game_name.unwrap_or_else(|| game_name.to_string()),
            tag_line: account.tag_line.unwrap_or_else(|| tag_line.to_string()),
            summoner_level: summoner.summoner_level,
            profile_icon_id: summoner.profile_icon_id,
            solo,
            flex: find(&ranked, RankedQueue::Flex),
            top_champions,
            recent,
            fetched_at_ms: now,
        };
        self.profiles.put(key, profile.clone());
        Ok(profile)
    }

    /// Champion and role breakdown of the `count` (1 to [`PERFORMANCE_MAX`])
    /// most recent stored games of `puuid` (of `queue` when given). Only what
    /// is already stored is read: no Riot call. Synchronous (`spawn_blocking`).
    pub fn performance(
        &self,
        puuid: &str,
        queue: Option<u32>,
        count: u32,
    ) -> Result<PlayerPerformance, PlayerError> {
        let count = count.clamp(1, PERFORMANCE_MAX);
        let key = (puuid.to_string(), queue, count);
        if let Some(hit) = self.performances.get(&key) {
            return Ok(hit);
        }
        let (own, truncated) = self.repo.summaries_of(puuid, PERFORMANCE_SCAN)?;
        let mut perf = performance(puuid, &own, queue, count as usize);
        perf.truncated = truncated;
        self.performances.put(key, perf.clone());
        Ok(perf)
    }

    /// Synchronous: the route calls it inside `spawn_blocking`.
    pub fn lp(&self, puuid: &str) -> Result<LpHistory, PlayerError> {
        let points = self.repo.lp_history(puuid)?;
        let games = if points.len() < 2 {
            Vec::new()
        } else {
            let (stored, _) = self.repo.summaries_of(puuid, LP_SCAN)?;
            lp_games(&points, &stored, puuid)
        };
        Ok(LpHistory {
            puuid: puuid.to_string(),
            points,
            games,
        })
    }
}

impl<R: PlayerApi + TimelineApi + MasteryListApi + 'static> PlayerQueries for PlayerService<R> {
    fn refresh_profile<'a>(
        &'a self,
        game_name: &'a str,
        tag_line: &'a str,
    ) -> BoxFuture<'a, Result<PlayerProfile, PlayerError>> {
        Box::pin(self.refresh_profile(game_name, tag_line))
    }

    fn mastery<'a>(
        &'a self,
        puuid: &'a str,
    ) -> BoxFuture<'a, Result<Vec<ChampionMastery>, PlayerError>> {
        Box::pin(self.mastery(puuid))
    }

    fn profile<'a>(
        &'a self,
        game_name: &'a str,
        tag_line: &'a str,
    ) -> BoxFuture<'a, Result<PlayerProfile, PlayerError>> {
        Box::pin(PlayerService::profile(self, game_name, tag_line))
    }
    fn history<'a>(
        &'a self,
        puuid: &'a str,
        start: u32,
        count: u32,
        queue: Option<u32>,
        expect: Option<u64>,
    ) -> BoxFuture<'a, Result<HistoryPage, PlayerError>> {
        Box::pin(PlayerService::history_expecting(
            self, puuid, start, count, queue, expect,
        ))
    }
    fn lp(&self, puuid: &str) -> Result<LpHistory, PlayerError> {
        PlayerService::lp(self, puuid)
    }
    fn performance(
        &self,
        puuid: &str,
        queue: Option<u32>,
        count: u32,
    ) -> Result<PlayerPerformance, PlayerError> {
        PlayerService::performance(self, puuid, queue, count)
    }

    fn match_timeline<'a>(
        &'a self,
        match_id: &'a str,
    ) -> BoxFuture<'a, Result<MatchTimeline, PlayerError>> {
        Box::pin(self.timeline(match_id))
    }

    fn early_deaths(&self, puuid: &str, ids: &[String]) -> Result<EarlyDeaths, PlayerError> {
        Ok(self.early.answer(&self.repo, puuid, ids)?)
    }
}

/// One LP refresh pass over the players viewed in the last 7 days; returns
/// the snapshots stored. Only changes are stored. Stops at the first rate
/// limit or auth error (the next pass retries).
pub async fn refresh_lp<R: PlayerApi>(
    riot: &R,
    repo: &Arc<Repo>,
    now: i64,
) -> Result<usize, PlayerError> {
    let mut stored = 0;
    let tracked = blocking(repo, move |r| r.tracked_since(now - LP_TRACK_FOR_MS)).await?;
    for puuid in tracked {
        let entries = match riot.ranked_by_puuid(&puuid).await {
            Ok(e) => e,
            Err(
                e @ RiotError::Http {
                    status: 401 | 403 | 429,
                    ..
                },
            ) => return Err(e.into()),
            Err(e) => {
                tracing::debug!("LP d'un joueur : {e}");
                continue;
            }
        };
        if let Some(solo) = find(&entries, RankedQueue::Solo) {
            let point = lp_point(&solo, now);
            if blocking(repo, move |r| r.record_lp(&puuid, &point, i64::MAX)).await? {
                stored += 1;
            }
        }
    }
    Ok(stored)
}

/// Deletes summaries older than `before_ms` in small batches (through the
/// date index), yielding between batches so `/v1/stats` is never blocked.
pub async fn prune_summaries(repo: &Arc<Repo>, before_ms: i64) -> Result<usize, PlayerError> {
    let mut total = 0;
    loop {
        let n = blocking(repo, move |r| {
            r.prune_match_summaries(before_ms, PRUNE_BATCH)
        })
        .await?;
        // Same retention as the summaries.
        let timelines = blocking(repo, move |r| {
            r.prune_match_timelines(before_ms, PRUNE_BATCH)
        })
        .await?;
        total += n;
        if n < PRUNE_BATCH && timelines < PRUNE_BATCH {
            if total > 0 {
                blocking(repo, |r| r.incremental_vacuum(1000)).await?;
            }
            return Ok(total);
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

/// Refreshes LP every 30 min and prunes old match summaries daily, until
/// `cancel`. `riot` should use background priority.
pub async fn run_lp_refresher<R: PlayerApi>(
    riot: R,
    repo: Arc<Repo>,
    summary_keep_days: u32,
    cancel: CancellationToken,
) {
    let keep_ms = i64::from(summary_keep_days) * 86_400_000;
    let mut last_prune: Option<Instant> = None;
    if let Err(e) = blocking(&repo, |r| r.delete_custom_games()).await {
        tracing::warn!("purge des parties personnalisées : {e}");
    }
    loop {
        tokio::select! {
            _ = cancel.cancelled() => return,
            _ = tokio::time::sleep(LP_REFRESH_EVERY) => {}
        }
        let now = now_ms();
        if last_prune.is_none_or(|t| t.elapsed() >= Duration::from_secs(86_400)) {
            match prune_summaries(&repo, now - keep_ms).await {
                Ok(n) if n > 0 => tracing::info!("{n} résumés de parties purgés"),
                Ok(_) => {}
                Err(e) => tracing::warn!("purge des résumés : {e}"),
            }
            match blocking(&repo, move |r| r.purge_inactive(now)).await {
                Ok(n) if n > 0 => tracing::info!("{n} lignes inactives purgées"),
                Ok(_) => {}
                Err(e) => tracing::warn!("purge des données inactives : {e}"),
            }
            last_prune = Some(Instant::now());
        }
        let pass = tokio::select! {
            _ = cancel.cancelled() => return,
            r = refresh_lp(&riot, &repo, now) => r,
        };
        match pass {
            Ok(n) if n > 0 => tracing::info!("LP : {n} relevé(s) ajouté(s)"),
            Ok(_) => {}
            Err(e) => tracing::warn!("rafraîchissement des LP : {e}"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::riot::client::{Account, Summoner};
    use serde_json::{json, Value};

    #[derive(Default)]
    struct Script {
        accounts: HashMap<String, Account>,
        ranked: Vec<RankedEntryDto>,
        timeline_err: Option<u16>,
        timeline_unreadable: bool,
        ranked_err: Option<u16>,
        mastery_err: Option<u16>,
        ids: Vec<String>,
        matches: HashMap<String, Value>,
        match_err: Option<u16>,
        /// Matches whose body takes 1000 s (blocked behind a limiter pause).
        slow: Vec<String>,
        /// Queue of each match, for the `queue` filter of the ids call.
        queues: HashMap<String, u32>,
        log: Vec<String>,
    }

    #[derive(Clone, Default)]
    struct Fake(Arc<Mutex<Script>>);

    impl Fake {
        fn with<T>(&self, f: impl FnOnce(&mut Script) -> T) -> T {
            f(&mut self.0.lock().unwrap())
        }
        fn count(&self, prefix: &str) -> usize {
            self.with(|s| s.log.iter().filter(|c| c.starts_with(prefix)).count())
        }
    }

    fn err(status: u16) -> RiotError {
        RiotError::Http {
            status,
            retry_after: None,
        }
    }

    impl PlayerApi for Fake {
        async fn account_by_riot_id(&self, name: &str, tag: &str) -> Result<Account, RiotError> {
            self.with(|s| {
                s.log.push(format!("account {name}#{tag}"));
                s.accounts
                    .get(&format!("{name}#{tag}").to_lowercase())
                    .cloned()
                    .ok_or(err(404))
            })
        }
        async fn summoner_by_puuid(&self, puuid: &str) -> Result<Summoner, RiotError> {
            self.with(|s| s.log.push(format!("summoner {puuid}")));
            Ok(Summoner {
                profile_icon_id: 29,
                summoner_level: 312,
            })
        }
        async fn ranked_by_puuid(&self, puuid: &str) -> Result<Vec<RankedEntryDto>, RiotError> {
            self.with(|s| {
                s.log.push(format!("ranked {puuid}"));
                match s.ranked_err {
                    Some(c) => Err(err(c)),
                    None => Ok(s.ranked.clone()),
                }
            })
        }
        async fn recent_match_ids(
            &self,
            puuid: &str,
            start: u32,
            count: u32,
            queue: Option<u32>,
        ) -> Result<Vec<String>, RiotError> {
            self.with(|s| {
                let q = queue.map_or(String::new(), |q| format!(" q{q}"));
                s.log.push(format!("ids {puuid} {start} {count}{q}"));
                Ok(s.ids
                    .iter()
                    .filter(|id| queue.is_none_or(|q| s.queues.get(*id) == Some(&q)))
                    .skip(start as usize)
                    .take(count as usize)
                    .cloned()
                    .collect())
            })
        }
        async fn match_by_id(&self, id: &str) -> Result<Value, RiotError> {
            if self.with(|s| s.slow.iter().any(|m| m == id)) {
                tokio::time::sleep(Duration::from_secs(1000)).await;
            }
            self.with(|s| {
                s.log.push(format!("match {id}"));
                if let Some(c) = s.match_err {
                    if c != 429 || id == "M1" {
                        return Err(err(c));
                    }
                }
                s.matches.get(id).cloned().ok_or(err(404))
            })
        }
    }

    impl TimelineApi for Fake {
        async fn match_timeline(&self, id: &str) -> Result<Value, RiotError> {
            tokio::time::sleep(Duration::from_millis(20)).await;
            self.with(|s| {
                s.log.push(format!("timeline {id}"));
                match s.timeline_err {
                    Some(c) => Err(err(c)),
                    None if s.timeline_unreadable => Ok(json!({})),
                    None => Ok(json!({"info": {"frames": []}})),
                }
            })
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_timeline_costs_one_call_however_it_is_opened() {
        let (fake, repo, svc) = setup();
        assert!(matches!(
            svc.timeline("M1").await,
            Err(PlayerError::NotFound)
        ));
        repo.put_match_summary(&parse_match(&body("M1", (1, "Annie"), true)).unwrap())
            .unwrap();
        let (a, b) = tokio::join!(svc.timeline("M1"), svc.timeline("M1"));
        assert_eq!(a.unwrap(), b.unwrap());
        svc.timeline("M1").await.unwrap();
        assert_eq!(fake.count("timeline "), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn an_unreadable_timeline_is_asked_again() {
        let (fake, repo, svc) = setup();
        repo.put_match_summary(&parse_match(&body("M1", (1, "Annie"), true)).unwrap())
            .unwrap();
        fake.with(|s| s.timeline_unreadable = true);
        assert!(matches!(
            svc.timeline("M1").await,
            Err(PlayerError::NotFound)
        ));
        fake.with(|s| s.timeline_unreadable = false);
        assert!(svc.timeline("M1").await.is_ok());
        assert_eq!(fake.count("timeline "), 2);
    }

    #[tokio::test(start_paused = true)]
    async fn a_missing_timeline_is_remembered_but_not_a_failure() {
        let (fake, repo, svc) = setup();
        repo.put_match_summary(&parse_match(&body("M1", (1, "Annie"), true)).unwrap())
            .unwrap();
        for code in [429, 503] {
            fake.with(|s| s.timeline_err = Some(code));
            assert!(svc.timeline("M1").await.is_err());
        }
        fake.with(|s| s.timeline_err = Some(404));
        for _ in 0..2 {
            assert!(matches!(
                svc.timeline("M1").await,
                Err(PlayerError::NotFound)
            ));
        }
        assert_eq!(fake.count("timeline "), 3);
    }

    fn body(id: &str, champ: (u32, &str), win: bool) -> Value {
        let mut m: Value =
            serde_json::from_str(include_str!("../../tests/fixtures/match_full.json")).unwrap();
        m["metadata"]["matchId"] = json!(id);
        m["info"]["participants"][0]["championId"] = json!(champ.0);
        m["info"]["participants"][0]["championName"] = json!(champ.1);
        for i in 0..10 {
            let team_won = (i < 5) == win;
            m["info"]["participants"][i]["win"] = json!(team_won);
        }
        m
    }

    fn solo(lp: u32) -> RankedEntryDto {
        RankedEntryDto {
            queue_type: "RANKED_SOLO_5x5".into(),
            tier: "GOLD".into(),
            rank: "II".into(),
            league_points: lp,
            wins: 30,
            losses: 25,
        }
    }

    fn setup() -> (Fake, Arc<Repo>, PlayerService<Fake>) {
        let fake = Fake::default();
        fake.with(|s| {
            s.accounts.insert(
                "joueur 0#euw".into(),
                Account {
                    puuid: "puuid-0".into(),
                    game_name: Some("Joueur 0".into()),
                    tag_line: Some("EUW".into()),
                },
            );
            s.ranked = vec![
                solo(47),
                RankedEntryDto {
                    queue_type: "RANKED_FLEX_SR".into(),
                    tier: "SILVER".into(),
                    rank: "I".into(),
                    league_points: 12,
                    wins: 4,
                    losses: 6,
                },
                RankedEntryDto {
                    queue_type: "CHERRY".into(),
                    tier: "".into(),
                    rank: "".into(),
                    league_points: 0,
                    wins: 1,
                    losses: 1,
                },
            ];
            let games = [
                ("M1", (103, "Ahri"), true),
                ("M2", (103, "Ahri"), false),
                ("M3", (64, "LeeSin"), true),
                ("M4", (103, "Ahri"), true),
            ];
            for (id, champ, win) in games {
                s.ids.push(id.into());
                s.matches.insert(id.into(), body(id, champ, win));
            }
        });
        let repo = Arc::new(Repo::open(":memory:").unwrap());
        let svc = PlayerService::new(fake.clone(), repo.clone());
        (fake, repo, svc)
    }

    #[tokio::test(start_paused = true)]
    async fn profile_combines_account_rank_and_recent_games() {
        let (fake, repo, svc) = setup();
        let p = svc.profile("JOUEUR 0", "euw").await.unwrap();
        assert_eq!(p.puuid, "puuid-0");
        assert_eq!(
            (p.game_name.as_str(), p.tag_line.as_str()),
            ("Joueur 0", "EUW")
        );
        assert_eq!((p.summoner_level, p.profile_icon_id), (312, 29));
        let solo = p.solo.unwrap();
        assert_eq!(
            (solo.tier.as_str(), solo.division.as_str(), solo.lp),
            ("GOLD", "II", 47)
        );
        assert_eq!(p.flex.unwrap().tier, "SILVER");
        assert_eq!(p.recent, RecentForm { games: 4, wins: 3 });
        let top: Vec<_> = p
            .top_champions
            .iter()
            .map(|c| (c.champion_name.as_str(), c.games, c.wins))
            .collect();
        assert_eq!(top, [("Ahri", 3, 2), ("LeeSin", 1, 1)]);
        assert_eq!(p.top_champions[0].kills, 15);
        // A solo/duo LP snapshot is stored and the player is tracked.
        assert_eq!(repo.lp_history("puuid-0").unwrap().len(), 1);
        assert_eq!(repo.tracked_since(0).unwrap(), ["puuid-0"]);
        assert_eq!(fake.count("match "), 4);
    }

    #[tokio::test(start_paused = true)]
    async fn profile_and_history_are_cached_for_two_minutes() {
        let (fake, _, svc) = setup();
        let read = svc.profile("Joueur 0", "EUW").await.unwrap();
        let cached = svc.profile("joueur 0", "euw").await.unwrap();
        // L'heure de lecture est celle de Riot, pas celle de la réponse en cache.
        assert!(read.fetched_at_ms > 0);
        assert_eq!(cached.fetched_at_ms, read.fetched_at_ms);
        svc.history("puuid-0", 0, HISTORY_PAGE_DEFAULT, None)
            .await
            .unwrap();
        assert_eq!(fake.count("account "), 1);
        assert_eq!(
            fake.count("ids "),
            1,
            "the profile's history page is reused"
        );
        tokio::time::advance(PROFILE_TTL + Duration::from_secs(1)).await;
        svc.profile("Joueur 0", "EUW").await.unwrap();
        assert_eq!(fake.count("account "), 2);
        assert_eq!(fake.count("ids "), 2);
        // Matches are stored: never fetched twice.
        assert_eq!(fake.count("match "), 4);
    }

    #[tokio::test(start_paused = true)]
    async fn unknown_riot_id_is_not_found() {
        let (_, _, svc) = setup();
        assert!(matches!(
            svc.profile("Personne", "EUW").await,
            Err(PlayerError::NotFound)
        ));
    }

    #[tokio::test(start_paused = true)]
    async fn history_pages_count_and_has_more() {
        let (fake, _, svc) = setup();
        let p = svc.history("puuid-0", 0, 99, None).await.unwrap();
        assert_eq!(p.matches.len(), 4);
        assert!(!p.has_more);
        assert!(
            fake.with(|s| s.log.contains(&"ids puuid-0 0 20".to_string())),
            "count capped"
        );
        let p = svc.history("puuid-0", 1, 2, None).await.unwrap();
        let ids: Vec<_> = p.matches.iter().map(|m| m.match_id.as_str()).collect();
        assert_eq!(ids, ["M2", "M3"]);
        assert!(p.has_more);
        assert_eq!(p.start, 1);
    }

    #[tokio::test(start_paused = true)]
    async fn performance_reads_stored_games_only_and_is_cached() {
        let (fake, _, svc) = setup();
        // Nothing stored yet: empty, and no Riot call.
        let empty = svc.performance("puuid-0", None, 30).unwrap();
        assert_eq!(empty.games, 0);
        assert_eq!(fake.with(|s| s.log.len()), 0);
        tokio::time::advance(PERFORMANCE_TTL + Duration::from_secs(1)).await;
        svc.history("puuid-0", 0, 20, None).await.unwrap();
        let calls = fake.with(|s| s.log.len());
        let p = svc.performance("puuid-0", None, 30).unwrap();
        assert_eq!(p.games, 4);
        assert_eq!(p.champions[0].champion_name, "Ahri");
        assert_eq!(p.champions[0].games, 3);
        // `count` limits to the newest games; unknown queue: none.
        assert_eq!(svc.performance("puuid-0", None, 2).unwrap().games, 2);
        assert_eq!(svc.performance("puuid-0", Some(450), 30).unwrap().games, 0);
        assert_eq!(fake.with(|s| s.log.len()), calls);
    }

    /// Worst case of the bound: 5 000 stored summaries scanned, 100 of them the
    /// player's. About 115 ms measured in an unoptimised test build (goal: under
    /// 200 ms); the bound leaves margin for slow machines.
    #[tokio::test(start_paused = true)]
    async fn performance_over_a_full_scan_window_is_fast() {
        let (_, repo, svc) = setup();
        for i in 0..PERFORMANCE_SCAN {
            let mut m = parse_match(&body(&format!("S{i}"), (103, "Ahri"), true)).unwrap();
            m.game_creation = i as i64;
            if i % 50 != 0 {
                for p in &mut m.participants {
                    p.puuid = format!("other-{i}-{}", p.puuid);
                }
            }
            repo.put_match_summary(&m).unwrap();
        }
        let t = std::time::Instant::now();
        let p = svc.performance("puuid-0", None, PERFORMANCE_MAX).unwrap();
        let took = t.elapsed();
        assert_eq!(p.games, 100);
        assert!(!p.truncated);
        assert!(took < Duration::from_millis(1500), "{took:?}");
        eprintln!("performance scan: {took:?}");
        // One more stored summary than the window: older games may be unseen.
        let mut extra = parse_match(&body("OLDEST", (103, "Ahri"), true)).unwrap();
        extra.game_creation = -1;
        repo.put_match_summary(&extra).unwrap();
        let p = svc.performance("puuid-0", Some(420), 99).unwrap();
        assert!(p.truncated);
    }

    #[tokio::test(start_paused = true)]
    async fn an_expected_game_missing_from_the_cache_is_fetched_again_but_not_too_often() {
        let (fake, _, svc) = setup();
        let ask = |game| svc.history_expecting("puuid-0", 0, 20, None, Some(game));
        let first = svc.history("puuid-0", 0, 20, None).await.unwrap();
        assert_eq!(first.matches.len(), 4);
        // Riot now has the game that just ended.
        fake.with(|s| {
            s.matches
                .insert("EUW1_77".into(), body("EUW1_77", (103, "Ahri"), true));
            s.ids.insert(0, "EUW1_77".into());
        });
        // Too young to be fetched again.
        assert_eq!(ask(77).await.unwrap(), first);
        assert_eq!(fake.count("ids "), 1);
        tokio::time::sleep(HISTORY_REFRESH_MIN).await;
        // Without an expected game the cache keeps answering.
        assert_eq!(svc.history("puuid-0", 0, 20, None).await.unwrap(), first);
        let fresh = ask(77).await.unwrap();
        assert_eq!(fresh.matches[0].match_id, "EUW1_77");
        assert_eq!(fake.count("ids "), 2);
        // Found: cached again, however old (within the TTL). `_7` is another game.
        tokio::time::sleep(HISTORY_REFRESH_MIN).await;
        ask(77).await.unwrap();
        assert_eq!(fake.count("ids "), 2);
        ask(7).await.unwrap();
        assert_eq!(fake.count("ids "), 3);
    }

    #[tokio::test(start_paused = true)]
    async fn history_carries_scores_computed_from_stored_matches() {
        let (fake, _, svc) = setup();
        let p = svc.history("puuid-0", 0, 20, None).await.unwrap();
        assert_eq!(p.scores.len(), 4);
        assert_eq!(p.scores[0].match_id, p.matches[0].match_id);
        assert_eq!(p.scores[0].players.len(), 10);
        let avg = p.average.clone().unwrap();
        assert_eq!(avg.games, 4);
        // Scores come from the stored summaries: no call beyond the fetch.
        assert_eq!(fake.count("match "), 4);
        let json = serde_json::to_value(&p).unwrap();
        // M1 is won by team 100 (puuid-0..4): its best player is the MVP, the
        // best of team 200 (puuid-5..9) the Ace, nobody else has a badge.
        let badge_of = |kind: &str| -> Vec<String> {
            json["scores"][0]["players"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|p| p["badge"] == kind)
                .map(|p| p["puuid"].as_str().unwrap().to_string())
                .collect()
        };
        let (mvp, ace) = (badge_of("mvp"), badge_of("ace"));
        assert_eq!((mvp.len(), ace.len()), (1, 1));
        assert!(
            ("puuid-0"..="puuid-4").contains(&mvp[0].as_str()),
            "{mvp:?}"
        );
        assert!(
            ("puuid-5"..="puuid-9").contains(&ace[0].as_str()),
            "{ace:?}"
        );
        let badges = json["scores"][0]["players"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|p| !p["badge"].is_null())
            .count();
        assert_eq!(badges, 2);
        // An old server's page (no scores) still reads.
        let mut old = json;
        old.as_object_mut().unwrap().remove("scores");
        old.as_object_mut().unwrap().remove("average");
        let page: HistoryPage = serde_json::from_value(old).unwrap();
        assert!(page.scores.is_empty() && page.average.is_none());
    }

    #[tokio::test(start_paused = true)]
    async fn queue_filter_goes_to_riot_and_has_its_own_cache_entry() {
        let (fake, _, svc) = setup();
        fake.with(|s| {
            s.queues.insert("M1".into(), 420);
            s.queues.insert("M3".into(), 420);
            s.queues.insert("M2".into(), 450);
        });
        let solo = svc.history("puuid-0", 0, 20, Some(420)).await.unwrap();
        let ids: Vec<_> = solo.matches.iter().map(|m| m.match_id.as_str()).collect();
        assert_eq!(ids, ["M1", "M3"]);
        assert!(fake.with(|s| s.log.contains(&"ids puuid-0 0 20 q420".to_string())));
        // The unfiltered page is another request; each one is cached.
        assert_eq!(
            svc.history("puuid-0", 0, 20, None)
                .await
                .unwrap()
                .matches
                .len(),
            4
        );
        svc.history("puuid-0", 0, 20, Some(420)).await.unwrap();
        assert_eq!(fake.count("ids "), 2);
    }

    #[tokio::test(start_paused = true)]
    async fn stored_match_summaries_are_reused() {
        let (fake, repo, svc) = setup();
        let stored = parse_match(&body("M1", (1, "Annie"), true)).unwrap();
        repo.put_match_summary(&stored).unwrap();
        let p = svc.history("puuid-0", 0, 1, None).await.unwrap();
        assert_eq!(p.matches[0].participants[0].champion_name, "Annie");
        assert_eq!(fake.count("match "), 0);
    }

    #[tokio::test(start_paused = true)]
    async fn rate_limited_history_is_an_error_and_not_cached() {
        let (fake, _, svc) = setup();
        fake.with(|s| s.match_err = Some(429));
        assert!(matches!(
            svc.history("puuid-0", 0, 20, None).await,
            Err(PlayerError::RateLimited)
        ));
        fake.with(|s| s.match_err = None);
        assert_eq!(
            svc.history("puuid-0", 0, 20, None)
                .await
                .unwrap()
                .matches
                .len(),
            4
        );
    }

    #[tokio::test(start_paused = true)]
    async fn one_429_fails_the_page_at_once_without_waiting_for_the_others() {
        let (fake, _, svc) = setup();
        fake.with(|s| {
            s.match_err = Some(429);
            s.slow = vec!["M2".into(), "M3".into(), "M4".into()];
        });
        let t = Instant::now();
        assert!(matches!(
            svc.history("puuid-0", 0, 10, None).await,
            Err(PlayerError::RateLimited)
        ));
        assert!(t.elapsed() < Duration::from_secs(1), "{:?}", t.elapsed());
    }

    #[tokio::test(start_paused = true)]
    async fn profile_reads_at_most_the_ten_most_recent_matches() {
        let (fake, _, svc) = setup();
        fake.with(|s| {
            for i in 5..30 {
                let id = format!("M{i}");
                s.ids.push(id.clone());
                s.matches.insert(id.clone(), body(&id, (103, "Ahri"), true));
            }
        });
        let p = svc.profile("Joueur 0", "EUW").await.unwrap();
        assert_eq!(p.recent.games, 10);
        assert_eq!(fake.count("match "), 10);
        assert_eq!(fake.count("ids puuid-0 0 10"), 1);
        // 3 profile calls + ids + 10 bodies: well under the 24 of before.
        assert_eq!(fake.with(|s| s.log.len()), 1 + 1 + 1 + 1 + 10);
        // The history tab's first page is the same request: free.
        svc.history("puuid-0", 0, HISTORY_PAGE_DEFAULT, None)
            .await
            .unwrap();
        assert_eq!(fake.count("ids "), 1);
        assert_eq!(fake.count("match "), 10);
    }

    #[tokio::test(start_paused = true)]
    async fn prune_removes_old_summaries_in_batches() {
        let repo = Arc::new(Repo::open(":memory:").unwrap());
        for i in 0..(PRUNE_BATCH as i64 * 2 + 5) {
            let mut m = parse_match(&body(&format!("X{i}"), (1, "A"), true)).unwrap();
            m.game_creation = i;
            repo.put_match_summary(&m).unwrap();
        }
        let n = prune_summaries(&repo, PRUNE_BATCH as i64 * 2)
            .await
            .unwrap();
        assert_eq!(n, PRUNE_BATCH * 2);
        assert!(repo
            .match_summary(&format!("X{}", PRUNE_BATCH * 2))
            .unwrap()
            .is_some());
    }

    #[tokio::test(start_paused = true)]
    async fn year_old_summaries_are_purged_and_recent_ones_kept() {
        let repo = Arc::new(Repo::open(":memory:").unwrap());
        let now = 1_000 * 86_400_000_i64;
        let keep_ms = 365 * 86_400_000_i64;
        for (id, age_days) in [("old", 366), ("edge", 364), ("new", 1)] {
            let mut m = parse_match(&body(id, (1, "A"), true)).unwrap();
            m.game_creation = now - age_days * 86_400_000;
            repo.put_match_summary(&m).unwrap();
        }
        assert_eq!(prune_summaries(&repo, now - keep_ms).await.unwrap(), 1);
        assert!(repo.match_summary("old").unwrap().is_none());
        assert!(repo.match_summary("edge").unwrap().is_some());
        assert!(repo.match_summary("new").unwrap().is_some());
    }

    #[tokio::test(start_paused = true)]
    async fn vanished_match_is_skipped() {
        let (fake, _, svc) = setup();
        fake.with(|s| s.matches.remove("M2"));
        let p = svc.history("puuid-0", 0, 20, None).await.unwrap();
        assert_eq!(p.matches.len(), 3);
    }

    #[test]
    fn summarize_skips_remakes_and_other_players() {
        let mut a = parse_match(&body("A", (103, "Ahri"), true)).unwrap();
        let b = parse_match(&body("B", (103, "Ahri"), false)).unwrap();
        a.remake = true;
        let (top, form) = summarize("puuid-0", &[a, b.clone()]);
        assert_eq!(form, RecentForm { games: 1, wins: 0 });
        assert_eq!(top.len(), 1);
        let (top, form) = summarize("someone-else", &[b]);
        assert!(top.is_empty());
        assert_eq!(form.games, 0);
    }

    #[tokio::test(start_paused = true)]
    async fn lp_refresh_stores_only_changes_of_recently_viewed_players() {
        let (fake, repo, _) = setup();
        let now = 100 * 86_400_000;
        repo.touch_tracked("recent", now - 86_400_000).unwrap();
        repo.touch_tracked("old", now - 8 * 86_400_000).unwrap();
        assert_eq!(refresh_lp(&fake, &repo, now).await.unwrap(), 1);
        assert_eq!(fake.count("ranked "), 1);
        assert_eq!(fake.count("ranked recent"), 1);
        // Unchanged 30 min later: nothing new, even past the 10-min window.
        assert_eq!(refresh_lp(&fake, &repo, now + 1_800_000).await.unwrap(), 0);
        fake.with(|s| s.ranked = vec![solo(68)]);
        assert_eq!(refresh_lp(&fake, &repo, now + 3_600_000).await.unwrap(), 1);
        let lps: Vec<u32> = repo
            .lp_history("recent")
            .unwrap()
            .iter()
            .map(|p| p.lp)
            .collect();
        assert_eq!(lps, [47, 68]);
        fake.with(|s| s.ranked_err = Some(429));
        assert!(matches!(
            refresh_lp(&fake, &repo, now).await,
            Err(PlayerError::RateLimited)
        ));
    }

    #[tokio::test(start_paused = true)]
    async fn profile_snapshot_dedupes_within_ten_minutes() {
        let (fake, repo, svc) = setup();
        svc.profile("Joueur 0", "EUW").await.unwrap();
        tokio::time::advance(PROFILE_TTL + Duration::from_secs(1)).await;
        // Same LP: the cache expired but the snapshot is not stored again
        // (wall clock moved by less than 10 min).
        svc.profile("Joueur 0", "EUW").await.unwrap();
        assert_eq!(repo.lp_history("puuid-0").unwrap().len(), 1);
        fake.with(|s| s.ranked = vec![solo(66)]);
        tokio::time::advance(PROFILE_TTL + Duration::from_secs(1)).await;
        svc.profile("Joueur 0", "EUW").await.unwrap();
        assert_eq!(repo.lp_history("puuid-0").unwrap().len(), 2);
    }

    impl MasteryListApi for Fake {
        async fn masteries(&self, puuid: &str) -> Result<Vec<ChampionMastery>, RiotError> {
            self.with(|s| {
                s.log.push(format!("mastery {puuid}"));
                match s.mastery_err {
                    Some(c) => Err(err(c)),
                    None => Ok(vec![ChampionMastery {
                        champion_id: 103,
                        level: 7,
                        points: 123_456,
                    }]),
                }
            })
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_viewed_players_mastery_costs_one_call_per_half_hour() {
        let (fake, _, svc) = setup();
        let first = svc.mastery("puuid-9").await.unwrap();
        assert_eq!(first[0].points, 123_456);
        assert_eq!(svc.mastery("puuid-9").await.unwrap(), first);
        assert_eq!(fake.count("mastery "), 1);
        tokio::time::advance(MASTERY_TTL + Duration::from_secs(1)).await;
        svc.mastery("puuid-9").await.unwrap();
        assert_eq!(fake.count("mastery "), 2);
        fake.with(|s| s.mastery_err = Some(429));
        assert!(matches!(
            svc.mastery("puuid-8").await,
            Err(PlayerError::RateLimited)
        ));
    }

    #[tokio::test(start_paused = true)]
    async fn an_erased_players_mastery_is_never_asked() {
        let (fake, repo, svc) = setup();
        svc.mastery("puuid-9").await.unwrap();
        repo.forget_puuid("puuid-9").unwrap();
        assert!(matches!(
            svc.mastery("puuid-9").await,
            Err(PlayerError::NotFound)
        ));
        assert_eq!(fake.count("mastery "), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn a_refresh_reads_rank_and_games_again_but_not_twice_a_minute() {
        let (fake, _, svc) = setup();
        let first = svc.profile("Joueur 0", "EUW").await.unwrap();
        // Just read: too soon.
        assert!(matches!(
            svc.refresh_profile("Joueur 0", "EUW").await,
            Err(PlayerError::TooSoon)
        ));
        assert_eq!(fake.count("account "), 1);
        tokio::time::advance(REFRESH_MIN + Duration::from_secs(1)).await;
        fake.with(|s| s.ranked = vec![solo(60)]);
        let again = svc.refresh_profile("joueur 0", "euw").await.unwrap();
        assert_eq!(again.solo.unwrap().lp, 60);
        assert_eq!(fake.count("ids "), 2, "the cached games are dropped");
        assert_eq!(fake.count("match "), 4, "stored games are not asked again");
        assert!(first.fetched_at_ms > 0);
        assert!(matches!(
            svc.refresh_profile("Joueur 0", "EUW").await,
            Err(PlayerError::TooSoon)
        ));
        // Ordinary reads get the refreshed answer.
        let cached = svc.profile("Joueur 0", "EUW").await.unwrap();
        assert_eq!(cached.solo.unwrap().lp, 60);
    }

    #[tokio::test(start_paused = true)]
    async fn a_failed_refresh_keeps_the_delay_and_the_old_profile() {
        let (fake, _, svc) = setup();
        svc.profile("Joueur 0", "EUW").await.unwrap();
        tokio::time::advance(REFRESH_MIN + Duration::from_secs(1)).await;
        fake.with(|s| s.ranked_err = Some(503));
        assert!(svc.refresh_profile("Joueur 0", "EUW").await.is_err());
        assert!(matches!(
            svc.refresh_profile("Joueur 0", "EUW").await,
            Err(PlayerError::TooSoon)
        ));
        assert!(svc.profile("Joueur 0", "EUW").await.is_ok());
    }
    #[tokio::test(start_paused = true)]
    async fn a_custom_game_is_left_out_of_the_history_and_asked_once() {
        let (fake, repo, svc) = setup();
        fake.with(|s| {
            s.matches.get_mut("M2").unwrap()["info"]["queueId"] = json!(0);
        });
        for start in [0, 1] {
            let page = svc.history("puuid-0", start, 4, None).await.unwrap();
            assert!(page.matches.iter().all(|m| m.match_id != "M2"));
        }
        assert_eq!(repo.match_summary("M2").unwrap(), None);
        assert_eq!(fake.count("match M2"), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn looking_up_an_erased_player_keeps_nothing() {
        let (_, repo, svc) = setup();
        repo.forget_puuid("puuid-0").unwrap();
        svc.profile("Joueur 0", "EUW").await.unwrap();
        assert!(repo.tracked_since(0).unwrap().is_empty());
        assert!(repo.lp_history("puuid-0").unwrap().is_empty());
        for id in ["M1", "M2", "M3", "M4"] {
            assert_eq!(repo.match_summary(id).unwrap(), None, "{id}");
        }
    }
}
