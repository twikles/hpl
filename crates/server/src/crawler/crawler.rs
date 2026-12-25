use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicI64, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use hpl_shared::{CrawlerStatus, Tier};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;

use super::extract::{dragon_soul, extract_builds, is_remake};
use super::modes::{Batch, ModeBudget};
use crate::config::Config;
use crate::db::{DbError, Repo};
use crate::ddragon::{patch_of, DDragon, ItemKind};
use crate::riot::client::{RiotApi, RiotError};

/// (tier, division) pairs seeded, highest first: league-exp-v4 serves the
/// apex tiers under division I. Top-down so that the highest tiers are
/// refreshed first in each seed round.
pub const DIVISIONS: [(&str, &str); 31] = [
    ("CHALLENGER", "I"),
    ("GRANDMASTER", "I"),
    ("MASTER", "I"),
    ("DIAMOND", "I"),
    ("DIAMOND", "II"),
    ("DIAMOND", "III"),
    ("DIAMOND", "IV"),
    ("EMERALD", "I"),
    ("EMERALD", "II"),
    ("EMERALD", "III"),
    ("EMERALD", "IV"),
    ("PLATINUM", "I"),
    ("PLATINUM", "II"),
    ("PLATINUM", "III"),
    ("PLATINUM", "IV"),
    ("GOLD", "I"),
    ("GOLD", "II"),
    ("GOLD", "III"),
    ("GOLD", "IV"),
    ("SILVER", "I"),
    ("SILVER", "II"),
    ("SILVER", "III"),
    ("SILVER", "IV"),
    ("BRONZE", "I"),
    ("BRONZE", "II"),
    ("BRONZE", "III"),
    ("BRONZE", "IV"),
    ("IRON", "I"),
    ("IRON", "II"),
    ("IRON", "III"),
    ("IRON", "IV"),
];

/// Share of the crawl each tier gets, out of their sum (20). The owner plays
/// high elo: Diamond, Master, Grandmaster and Challenger get 10/20 = 50 % of
/// the players crawled combined (Diamond alone 4/20: it is the default
/// bracket of older apps and the biggest of the four). The apex tiers share
/// many games, so 2 each is enough. Every lower tier keeps a share so that
/// the Auto ranges (own tier and the one above) all have data: 2 each, 1 for
/// Iron and Bronze (Auto range Fer–Argent, Silver included).
pub const TIER_WEIGHTS: [(Tier, usize); 10] = [
    (Tier::Challenger, 2),
    (Tier::Grandmaster, 2),
    (Tier::Master, 2),
    (Tier::Diamond, 4),
    (Tier::Emerald, 2),
    (Tier::Platinum, 2),
    (Tier::Gold, 2),
    (Tier::Silver, 2),
    (Tier::Bronze, 1),
    (Tier::Iron, 1),
];

/// One turn per unit of weight, spread out (smooth weighted round-robin:
/// a heavy tier's turns are interleaved with the others, not bunched), highest
/// tier first on ties.
fn tier_schedule() -> Vec<Tier> {
    let total: isize = TIER_WEIGHTS.iter().map(|(_, w)| *w as isize).sum();
    let mut current = [0isize; TIER_WEIGHTS.len()];
    let mut out = Vec::with_capacity(total as usize);
    for _ in 0..total {
        for (c, (_, w)) in current.iter_mut().zip(TIER_WEIGHTS) {
            *c += w as isize;
        }
        let mut best = 0;
        for i in 1..current.len() {
            if current[i] > current[best] {
                best = i;
            }
        }
        current[best] -= total;
        out.push(TIER_WEIGHTS[best].0);
    }
    out
}

const RANKED_SOLO_QUEUE: u64 = 420;
const SEED_INTERVAL: Duration = Duration::from_secs(6 * 3600);
/// Divisions seeded per scheduling step: a seed round (31 divisions, up to
/// `max_pages_per_division` requests each) is spread over many steps, with a
/// player crawled after each one, instead of blocking the crawl for minutes.
const SEED_DIVISIONS_PER_STEP: usize = 2;
/// Failures (other than 429 and auth) after which a division is left for the
/// next seed round.
const SEED_MAX_FAILURES: u32 = 3;
/// A player no seed round has listed for this long has left their division.
const PLAYER_TTL_S: i64 = 14 * 86_400;
/// Rows removed per statement when purging seen-only matches.
const SEEN_PURGE_BATCH: usize = 500;
const PRUNE_INTERVAL: Duration = Duration::from_secs(24 * 3600);
const AUTH_PAUSE: Duration = Duration::from_secs(10 * 60);
const DDRAGON_RETRY: Duration = Duration::from_secs(60);
const NO_PLAYER_PAUSE: Duration = Duration::from_secs(30);
/// Breathing room between two players; the rate limiter does the real pacing.
const PLAYER_PAUSE: Duration = Duration::from_millis(50);
/// Short pause after a Riot or repo error that is not an auth error.
const ERROR_PAUSE: Duration = Duration::from_secs(5);

#[derive(Debug, thiserror::Error)]
pub enum CrawlError {
    #[error(transparent)]
    Riot(#[from] RiotError),
    #[error(transparent)]
    Db(#[from] DbError),
    #[error("data dragon indisponible")]
    DDragon,
}

pub(super) fn is_auth(e: &RiotError) -> bool {
    matches!(
        e,
        RiotError::Http {
            status: 401 | 403,
            ..
        }
    )
}

pub(super) fn is_rate_limited(e: &RiotError) -> bool {
    matches!(e, RiotError::Http { status: 429, .. })
}

/// A match id starts with its platform (`EUW1_…`): a transferred player still
/// lists the games of the former one, which are not this region's.
pub(super) fn other_platform(id: &str, platform: &str) -> bool {
    id.split_once('_')
        .is_some_and(|(p, _)| !p.eq_ignore_ascii_case(platform))
}

fn patch_key(p: &str) -> Option<(u32, u32)> {
    let (a, b) = p.split_once('.')?;
    Some((a.parse().ok()?, b.parse().ok()?))
}

/// Patches kept: `current` plus the newest `keep - 1` known patches older
/// than it. With `keep` = 2 and no older patch known, the previous one is
/// computed as major.minor-1 (when minor is 1 the season boundary is unknown,
/// so only `current` is kept).
fn allowed_patches(current: &str, known: &[String], keep: usize) -> Vec<String> {
    let Some(cur) = patch_key(current) else {
        return vec![current.to_string()];
    };
    let mut older: Vec<(u32, u32)> = known
        .iter()
        .filter_map(|p| patch_key(p))
        .filter(|k| *k < cur)
        .collect();
    older.sort_unstable_by(|a, b| b.cmp(a));
    older.dedup();
    let mut v = vec![current.to_string()];
    v.extend(
        older
            .iter()
            .take(keep.saturating_sub(1))
            .map(|(a, b)| format!("{a}.{b}")),
    );
    if keep == 2 && older.is_empty() && cur.1 > 1 {
        v.push(format!("{}.{}", cur.0, cur.1 - 1));
    }
    v
}

/// Drops seen-only matches older than `before_ms`, `batch` rows at a time.
fn purge_seen(repo: &Repo, before_ms: i64, batch: usize) -> Result<(), DbError> {
    while repo.purge_seen_matches(before_ms, batch)? == batch {}
    Ok(())
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs() as i64)
}

fn banned_champions(info: &Value) -> Vec<u32> {
    info["teams"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|t| t["bans"].as_array().into_iter().flatten())
        .filter_map(|b| b["championId"].as_i64())
        .filter(|&c| c >= 0)
        .map(|c| c as u32)
        .collect()
}

/// Work done since the server started, shared with `/v1/meta`.
#[derive(Debug, Default)]
pub struct CrawlCounters {
    players_crawled: AtomicU64,
    matches_stored: AtomicU64,
    matches_skipped: AtomicU64,
    pub(super) aram_calls: AtomicU64,
    pub(super) flex_calls: AtomicU64,
}

impl CrawlCounters {
    /// `(players crawled, matches stored, matches skipped)`.
    pub fn snapshot(&self) -> (u64, u64, u64) {
        (
            self.players_crawled.load(Ordering::Relaxed),
            self.matches_stored.load(Ordering::Relaxed),
            self.matches_skipped.load(Ordering::Relaxed),
        )
    }

    /// Riot calls spent on `(ARAM, Flex)`.
    pub fn mode_calls(&self) -> (u64, u64) {
        (
            self.aram_calls.load(Ordering::Relaxed),
            self.flex_calls.load(Ordering::Relaxed),
        )
    }

    fn bump(counter: &AtomicU64) {
        counter.fetch_add(1, Ordering::Relaxed);
    }
}

struct Schedule {
    last_seed: Option<Instant>,
    last_prune: Option<Instant>,
}

/// A division of the current seed round still to fetch.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
struct SeedTask {
    /// Index in [`DIVISIONS`].
    division: usize,
    /// Next page to request (pages before it are stored).
    page: u32,
    failures: u32,
}

/// Key of the seed round in the crawler's saved state.
const SEED_STATE: &str = "seed";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SeedState {
    started_at: i64,
    tasks: Vec<SeedTask>,
}

impl Schedule {
    fn due(last: Option<Instant>, every: Duration) -> bool {
        last.is_none_or(|t| t.elapsed() >= every)
    }
}

pub struct Crawler<R: RiotApi> {
    pub(super) riot: R,
    pub(super) repo: Arc<Repo>,
    ddragon: Arc<DDragon>,
    pub(super) cfg: Config,
    status: Arc<RwLock<CrawlerStatus>>,
    pub(super) counters: Arc<CrawlCounters>,
    /// Tier turns (see [`TIER_WEIGHTS`]) and position in them (see
    /// [`Crawler::next_player`]).
    schedule: Vec<Tier>,
    tier_cursor: AtomicUsize,
    /// Divisions left in the current seed round, in order.
    seed_queue: Mutex<VecDeque<SeedTask>>,
    /// Start of the current round, seconds since the epoch.
    seed_started: AtomicI64,
    /// What ARAM and Flex may still cost (see [`ModeBudget`]).
    pub(super) mode_budget: ModeBudget,
    /// ARAM and Flex lists asked for, to alternate the queues.
    pub(super) mode_turn: AtomicUsize,
    /// Games of the last list still to read (lost on restart: listed again
    /// through other players).
    pub(super) mode_pending: Mutex<Option<Batch>>,
}

impl<R: RiotApi> Crawler<R> {
    pub fn new(riot: R, repo: Arc<Repo>, ddragon: Arc<DDragon>, cfg: Config) -> Self {
        let mode_budget = ModeBudget::new(cfg.modes_share_percent, &cfg.rate_limits);
        Self {
            mode_budget,
            mode_turn: AtomicUsize::new(0),
            mode_pending: Mutex::new(None),
            riot,
            repo,
            ddragon,
            cfg,
            status: Arc::new(RwLock::new(CrawlerStatus::Idle)),
            counters: Arc::new(CrawlCounters::default()),
            schedule: tier_schedule(),
            tier_cursor: AtomicUsize::new(0),
            seed_queue: Mutex::new(VecDeque::new()),
            seed_started: AtomicI64::new(0),
        }
    }

    pub fn status_handle(&self) -> Arc<RwLock<CrawlerStatus>> {
        self.status.clone()
    }

    pub fn counters_handle(&self) -> Arc<CrawlCounters> {
        self.counters.clone()
    }

    fn set_status(&self, s: CrawlerStatus) {
        *self.status.write().unwrap_or_else(|e| e.into_inner()) = s;
    }

    /// Updates the status for auth and rate-limit errors.
    pub(super) fn note(&self, e: &RiotError) {
        if is_auth(e) {
            tracing::error!("Clé API Riot refusée (expirée ?)");
            self.set_status(CrawlerStatus::AuthError);
        } else if is_rate_limited(e) {
            self.set_status(CrawlerStatus::RateLimited);
        }
    }

    /// Current patch and the patches to keep. Fails when Data Dragon is
    /// unreachable or reports no version.
    async fn patches(&self) -> Result<(String, Vec<String>), CrawlError> {
        let current = match self.ddragon.current_patch().await {
            Ok(p) if !p.is_empty() => p,
            Ok(_) => return Err(CrawlError::DDragon),
            Err(e) => {
                tracing::warn!("data dragon: {}", crate::error_chain(&e));
                return Err(CrawlError::DDragon);
            }
        };
        let allowed = allowed_patches(&current, &self.repo.patches()?, self.cfg.keep_patches);
        Ok((current, allowed))
    }

    /// The schedule of a starting crawler: the seed round saved by the previous
    /// process goes on where it stopped, or counts as done for the rest of its
    /// [`SEED_INTERVAL`]. A deploy restarts the server several times an hour,
    /// and a whole round costs some 300 requests.
    fn resume(&self) -> Schedule {
        let mut sched = Schedule {
            last_seed: None,
            last_prune: None,
        };
        let saved = match self.repo.crawler_state(SEED_STATE) {
            Ok(saved) => saved.and_then(|s| serde_json::from_str::<SeedState>(&s).ok()),
            Err(e) => {
                tracing::warn!("reprise de la récolte : {}", crate::error_chain(&e));
                None
            }
        };
        let Some(saved) = saved else {
            return sched;
        };
        let age = u64::try_from(now_secs() - saved.started_at)
            .map(Duration::from_secs)
            .unwrap_or(SEED_INTERVAL);
        if age >= SEED_INTERVAL {
            return sched;
        }
        let now = Instant::now();
        sched.last_seed = Some(now.checked_sub(age).unwrap_or(now));
        self.seed_started.store(saved.started_at, Ordering::Relaxed);
        self.seed_queue().extend(
            saved
                .tasks
                .into_iter()
                .filter(|t| t.division < DIVISIONS.len()),
        );
        sched
    }

    /// Keeps the round for [`Crawler::resume`]; `current` is the division
    /// being read, ahead of the queued ones. A failed write only costs a
    /// few requests after the next restart.
    fn save_seed(&self, current: Option<SeedTask>) {
        let state = SeedState {
            started_at: self.seed_started.load(Ordering::Relaxed),
            tasks: current
                .into_iter()
                .chain(self.seed_queue().iter().copied())
                .collect(),
        };
        let saved = serde_json::to_string(&state)
            .map_err(|e| e.to_string())
            .and_then(|json| {
                self.repo
                    .set_crawler_state(SEED_STATE, &json)
                    .map_err(|e| e.to_string())
            });
        if let Err(e) = saved {
            tracing::warn!("avancement de la récolte non enregistré : {e}");
        }
    }

    fn seed_queue(&self) -> std::sync::MutexGuard<'_, VecDeque<SeedTask>> {
        self.seed_queue.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Starts a seed round: queues every division (top-down) not already
    /// queued by an unfinished round.
    fn start_seed_round(&self) {
        self.seed_started.store(now_secs(), Ordering::Relaxed);
        let mut q = self.seed_queue();
        for division in 0..DIVISIONS.len() {
            if !q.iter().any(|t| t.division == division) {
                q.push_back(SeedTask {
                    division,
                    page: 1,
                    failures: 0,
                });
            }
        }
        drop(q);
        self.save_seed(None);
    }

    fn seeding(&self) -> bool {
        !self.seed_queue().is_empty()
    }

    /// Seeds up to `budget` queued divisions: pages from the task's next page
    /// up to `max_pages_per_division`, stopping at the first empty page.
    ///
    /// A failing page never aborts the round: on a 429 the division goes
    /// back to the front and the step ends (the client has already paused
    /// the rate limiter for `Retry-After`, the next request waits for it);
    /// on another Riot error the division moves to the back and is retried
    /// later in the round (given up after [`SEED_MAX_FAILURES`]). Auth and
    /// database errors put it back in front and are returned.
    /// `Ok(true)` when the step stopped on a 429.
    async fn seed_step(&self, budget: usize) -> Result<bool, CrawlError> {
        for _ in 0..budget {
            let Some(mut task) = self.seed_queue().pop_front() else {
                return Ok(false);
            };
            let (tier, division) = DIVISIONS[task.division];
            while task.page <= self.cfg.max_pages_per_division {
                self.mode_budget.note_solo();
                let entries = match self.riot.league_entries(tier, division, task.page).await {
                    Ok(entries) => entries,
                    Err(e) => {
                        self.note(&e);
                        if is_auth(&e) || is_rate_limited(&e) {
                            self.seed_queue().push_front(task);
                            return if is_auth(&e) { Err(e.into()) } else { Ok(true) };
                        }
                        task.failures += 1;
                        tracing::warn!(
                            "seed {tier} {division} page {} : {}",
                            task.page,
                            crate::error_chain(&e)
                        );
                        if task.failures < SEED_MAX_FAILURES {
                            self.seed_queue().push_back(task);
                        }
                        break;
                    }
                };
                if entries.is_empty() {
                    break;
                }
                let players: Vec<_> = entries.into_iter().map(|e| (e.puuid, e.tier)).collect();
                if let Err(e) = self.repo.upsert_players(&players) {
                    self.seed_queue().push_front(task);
                    return Err(e.into());
                }
                task.page += 1;
                self.save_seed(Some(task));
            }
            self.save_seed(None);
        }
        Ok(false)
    }

    /// A whole seed round at once (failed divisions retried as in
    /// [`Crawler::seed_step`]). Returns at the first 429 (`Ok(false)`, the
    /// round stays queued), auth or database error; `Ok(true)` when done.
    pub async fn seed(&self) -> Result<bool, CrawlError> {
        self.start_seed_round();
        while self.seeding() {
            if self.seed_step(1).await? {
                return Ok(false);
            }
        }
        Ok(true)
    }

    /// Crawls the least recently crawled player; returns the matches stored.
    pub async fn crawl_one_player(&self) -> Result<usize, CrawlError> {
        Ok(self.crawl_next().await?.unwrap_or(0))
    }

    /// Next player to crawl, with their tier. Tiers take turns following
    /// [`TIER_WEIGHTS`] (a tier without players passes its turn to the next
    /// one) and, inside a tier, the least recently crawled player goes first.
    /// Without the turns, the never-crawled players that every seed brings in
    /// by the thousand in the big low tiers would always come first, and the
    /// small apex tiers would never be crawled again.
    fn next_player(&self) -> Result<Option<(String, Tier)>, DbError> {
        let n = self.schedule.len();
        let start = self.tier_cursor.load(Ordering::Relaxed);
        for step in 0..n {
            let turn = (start + step) % n;
            let tier = self.schedule[turn];
            if let Some(puuid) = self.repo.next_player_in(tier)? {
                self.tier_cursor.store(turn + 1, Ordering::Relaxed);
                return Ok(Some((puuid, tier)));
            }
        }
        Ok(None)
    }

    /// `None` when there is no player to crawl.
    async fn crawl_next(&self) -> Result<Option<usize>, CrawlError> {
        let Some((puuid, tier)) = self.next_player()? else {
            return Ok(None);
        };
        let (_, allowed) = self.patches().await?;
        let items = self.ddragon.items().await.map_err(|e| {
            tracing::warn!("data dragon: {}", crate::error_chain(&e));
            CrawlError::DDragon
        })?;
        let start = now_secs() - self.cfg.match_lookback_days as i64 * 86_400;
        self.mode_budget.note_solo();
        let ids = match self.riot.match_ids(&puuid, start).await {
            Ok(ids) => ids,
            Err(e) => {
                self.note(&e);
                if !is_auth(&e) && !is_rate_limited(&e) {
                    // Do not retry a failing player forever.
                    self.repo.mark_player_crawled(&puuid, now_secs())?;
                }
                return Err(e.into());
            }
        };
        let mut stored = 0;
        let mut rate_limited = false;
        for id in ids {
            if other_platform(&id, &self.cfg.platform) || self.repo.has_match(&id)? {
                continue;
            }
            match self.process_match(&id, tier, &allowed, &items).await {
                Ok(true) => {
                    stored += 1;
                    CrawlCounters::bump(&self.counters.matches_stored);
                }
                Ok(false) => CrawlCounters::bump(&self.counters.matches_skipped),
                Err(CrawlError::Riot(e)) if is_auth(&e) => {
                    self.note(&e);
                    return Err(e.into());
                }
                Err(CrawlError::Riot(e)) if is_rate_limited(&e) => {
                    // Not marked seen: picked up again on a later pass.
                    self.note(&e);
                    rate_limited = true;
                }
                Err(CrawlError::Riot(e @ RiotError::Http { status: 404, .. })) => {
                    tracing::warn!("match {id} ignoré : {}", crate::error_chain(&e));
                    self.repo.mark_match_seen(&id)?;
                }
                // Server error or timeout: not recorded, so that a later list
                // can bring the game back.
                Err(CrawlError::Riot(e)) => {
                    tracing::warn!("match {id} non lu : {}", crate::error_chain(&e));
                }
                Err(e) => return Err(e),
            }
        }
        self.repo.mark_player_crawled(&puuid, now_secs())?;
        CrawlCounters::bump(&self.counters.players_crawled);
        self.set_status(if rate_limited {
            CrawlerStatus::RateLimited
        } else {
            CrawlerStatus::Ok
        });
        if !rate_limited {
            self.modes_pass(&puuid, &allowed, &items, start).await;
        }
        Ok(Some(stored))
    }

    /// Fetches and stores one match; `Ok(false)` when it is skipped (marked seen).
    ///
    /// The match is stored with `tier`, the tier of the player whose match
    /// list it came from. This approximates the game's rank: matchmaking pairs
    /// players of similar MMR, but the other nine may sit a tier above or
    /// below. A match reached through several players keeps the tier of the
    /// first one crawled (already-known matches are skipped).
    async fn process_match(
        &self,
        id: &str,
        tier: Tier,
        allowed: &[String],
        items: &HashMap<u32, ItemKind>,
    ) -> Result<bool, CrawlError> {
        self.mode_budget.note_solo();
        let m = self.riot.get_match(id).await?;
        let info = &m["info"];
        let patch = patch_of(info["gameVersion"].as_str().unwrap_or_default());
        if info["queueId"].as_u64() != Some(RANKED_SOLO_QUEUE) || is_remake(info) {
            self.repo.mark_match_seen(id)?;
            return Ok(false);
        }
        if !allowed.contains(&patch) {
            // A patch newer than the current one (the first of `allowed`) is
            // Data Dragon lagging behind the game: left to be read again.
            let current = allowed.first().and_then(|p| patch_key(p));
            if !matches!((patch_key(&patch), current), (Some(p), Some(c)) if p > c) {
                self.repo.mark_match_seen(id)?;
            }
            return Ok(false);
        }
        self.mode_budget.note_solo();
        let timeline = self.riot.timeline(id).await?;
        let builds = extract_builds(&m, &timeline, items);
        let created = info["gameCreation"].as_i64().unwrap_or(0);
        self.repo.insert_crawled_match(
            id,
            &patch,
            tier,
            created,
            &builds,
            &banned_champions(info),
            &crate::studio::figures(&m, &timeline),
            &crate::otp::apex_players(&m),
        )?;
        if let Some((element, team)) = dragon_soul(&timeline) {
            self.repo.set_match_soul(id, &element, team)?;
        }
        Ok(true)
    }

    /// One scheduling step; returns how long to sleep before the next one.
    async fn cycle(&self, sched: &mut Schedule) -> Duration {
        let (_, allowed) = match self.patches().await {
            Ok(p) => p,
            Err(e) => {
                tracing::warn!("cycle suspendu : {e}");
                return DDRAGON_RETRY;
            }
        };
        if Schedule::due(sched.last_prune, PRUNE_INTERVAL) {
            let before_ms = (now_secs() - self.cfg.match_lookback_days as i64 * 86_400) * 1000;
            let pruned = self
                .repo
                // Aggregates first: the purge deletes what they are built from.
                .archive_patches_except(&allowed)
                .and_then(|_| self.repo.delete_patches_except(&allowed))
                .and_then(|()| purge_seen(&self.repo, before_ms, SEEN_PURGE_BATCH))
                .and_then(|()| self.repo.purge_modes(&allowed, before_ms))
                .and_then(|()| self.repo.expire_players(PLAYER_TTL_S).map(drop));
            match pruned {
                Ok(()) => sched.last_prune = Some(Instant::now()),
                Err(e) => {
                    tracing::error!("purge : {e}");
                    return ERROR_PAUSE;
                }
            }
        }
        if Schedule::due(sched.last_seed, SEED_INTERVAL) {
            sched.last_seed = Some(Instant::now());
            self.start_seed_round();
        }
        // A few divisions per step, then a player: the crawl goes on while
        // the round progresses.
        if self.seeding() {
            if let Err(e) = self.seed_step(SEED_DIVISIONS_PER_STEP).await {
                tracing::warn!("seed : {}", crate::error_chain(&e));
                if matches!(&e, CrawlError::Riot(r) if is_auth(r)) {
                    return AUTH_PAUSE;
                }
                return ERROR_PAUSE;
            }
        }
        match self.crawl_next().await {
            Ok(Some(_)) => PLAYER_PAUSE,
            Ok(None) => {
                self.set_status(CrawlerStatus::Idle);
                // Mid-round, the next divisions may bring players: go on.
                if self.seeding() {
                    PLAYER_PAUSE
                } else {
                    NO_PLAYER_PAUSE
                }
            }
            Err(CrawlError::Riot(e)) if is_auth(&e) => AUTH_PAUSE,
            Err(CrawlError::DDragon) => DDRAGON_RETRY,
            Err(e) => {
                tracing::warn!("crawl : {}", crate::error_chain(&e));
                ERROR_PAUSE
            }
        }
    }

    /// Seeds every 6 h (restarts included), prunes to [current, previous] daily, otherwise crawls.
    /// Returns promptly once `cancel` fires.
    pub async fn run(self, cancel: CancellationToken) {
        let mut sched = self.resume();
        loop {
            let pause = tokio::select! {
                _ = cancel.cancelled() => return,
                d = self.cycle(&mut sched) => d,
            };
            tokio::select! {
                _ = cancel.cancelled() => return,
                _ = tokio::time::sleep(pause) => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use std::collections::{HashMap, VecDeque};
    use std::sync::Mutex;
    use std::time::Duration;

    use serde_json::{json, Value};
    use tokio::time::Instant;
    use wiremock::matchers::path;
    use wiremock::{Mock, MockServer, ResponseTemplate};

    use super::*;
    use crate::riot::client::LeagueEntry;
    use hpl_shared::{Bracket, GameMode, Tier};

    #[derive(Default)]
    struct Script {
        league: HashMap<String, Vec<LeagueEntry>>,
        league_err: Option<u16>,
        /// Errors returned (in order) for a `tier/division/page` before it answers.
        league_errs: HashMap<String, VecDeque<u16>>,
        ids: VecDeque<Result<Vec<String>, u16>>,
        /// Answers to the ARAM and Flex lists, by queue.
        mode_ids: HashMap<u32, VecDeque<Result<Vec<String>, u16>>>,
        matches: HashMap<String, Result<Value, u16>>,
        timeline_err: Option<u16>,
        log: Vec<(String, Instant)>,
        start_times: Vec<i64>,
    }

    #[derive(Clone, Default)]
    struct Fake(Arc<Mutex<Script>>);

    impl Fake {
        fn with<T>(&self, f: impl FnOnce(&mut Script) -> T) -> T {
            f(&mut self.0.lock().unwrap())
        }
        fn calls(&self) -> Vec<String> {
            self.with(|s| s.log.iter().map(|(c, _)| c.clone()).collect())
        }
    }

    fn http_err(status: u16) -> RiotError {
        RiotError::Http {
            status,
            retry_after: None,
        }
    }

    impl RiotApi for Fake {
        async fn league_entries(
            &self,
            tier: &str,
            division: &str,
            page: u32,
        ) -> Result<Vec<LeagueEntry>, RiotError> {
            self.with(|s| {
                let key = format!("{tier}/{division}/{page}");
                s.log.push((format!("league {key}"), Instant::now()));
                if let Some(c) = s.league_err {
                    return Err(http_err(c));
                }
                if let Some(c) = s.league_errs.get_mut(&key).and_then(|q| q.pop_front()) {
                    return Err(http_err(c));
                }
                Ok(s.league.get(&key).cloned().unwrap_or_default())
            })
        }
        async fn match_ids(&self, puuid: &str, start: i64) -> Result<Vec<String>, RiotError> {
            self.with(|s| {
                s.log.push((format!("ids {puuid}"), Instant::now()));
                s.start_times.push(start);
                match s.ids.pop_front() {
                    Some(Ok(v)) => Ok(v),
                    Some(Err(c)) => Err(http_err(c)),
                    None => Ok(vec![]),
                }
            })
        }
        async fn mode_match_ids(
            &self,
            puuid: &str,
            queue: u32,
            _start: i64,
        ) -> Result<Vec<String>, RiotError> {
            self.with(|s| {
                s.log
                    .push((format!("modeids {queue} {puuid}"), Instant::now()));
                match s.mode_ids.get_mut(&queue).and_then(|q| q.pop_front()) {
                    Some(Ok(v)) => Ok(v),
                    Some(Err(c)) => Err(http_err(c)),
                    None => Ok(vec![]),
                }
            })
        }
        async fn get_match(&self, id: &str) -> Result<Value, RiotError> {
            self.with(|s| {
                s.log.push((format!("match {id}"), Instant::now()));
                match s.matches.get(id) {
                    Some(Ok(v)) => Ok(v.clone()),
                    Some(Err(c)) => Err(http_err(*c)),
                    None => Err(http_err(404)),
                }
            })
        }
        async fn timeline(&self, id: &str) -> Result<Value, RiotError> {
            self.with(|s| {
                s.log.push((format!("timeline {id}"), Instant::now()));
                match s.timeline_err {
                    Some(c) => Err(http_err(c)),
                    None => Ok(serde_json::from_str(include_str!(
                        "../../tests/fixtures/timeline.json"
                    ))
                    .unwrap()),
                }
            })
        }
    }

    fn entry(puuid: &str) -> LeagueEntry {
        entry_in(puuid, "DIAMOND")
    }

    fn entry_in(puuid: &str, tier: &str) -> LeagueEntry {
        LeagueEntry {
            puuid: puuid.into(),
            tier: tier.into(),
            rank: "I".into(),
        }
    }

    fn match_json(id: &str, queue: u64, version: &str) -> Value {
        let mut m: Value =
            serde_json::from_str(include_str!("../../tests/fixtures/match.json")).unwrap();
        m["metadata"]["matchId"] = json!(id);
        m["info"]["queueId"] = json!(queue);
        m["info"]["gameVersion"] = json!(version);
        m["info"]["gameCreation"] = json!(1_700_000_000_000i64);
        m["info"]["teams"] = json!([
            {"bans": [{"championId": 11, "pickTurn": 1}, {"championId": -1, "pickTurn": 2}]},
            {"bans": [{"championId": 22, "pickTurn": 6}]}
        ]);
        m
    }

    fn cfg() -> Config {
        let env = HashMap::from([("RIOT_API_KEY".to_string(), "k".to_string())]);
        let mut c = Config::from_env_map(&env).unwrap();
        c.max_pages_per_division = 3;
        c
    }

    struct Env {
        fake: Fake,
        repo: Arc<Repo>,
        crawler: Crawler<Fake>,
        _server: MockServer,
    }

    async fn setup(versions: Value) -> Env {
        let server = MockServer::start().await;
        Mock::given(path("/api/versions.json"))
            .respond_with(ResponseTemplate::new(200).set_body_json(versions.clone()))
            .mount(&server)
            .await;
        let latest = versions[0].as_str().unwrap_or("0.0.1").to_string();
        Mock::given(path(format!("/cdn/{latest}/data/fr_FR/item.json")))
            .respond_with(
                ResponseTemplate::new(200)
                    .set_body_string(include_str!("../../tests/fixtures/items.json")),
            )
            .mount(&server)
            .await;
        // No HTTP timeouts: paused virtual time would fire them while waiting
        // on the mock server.
        let dd = Arc::new(DDragon::with_config(
            Some(server.uri()),
            DDragon::CACHE_TTL,
            None,
            None,
        ));
        // Warm the cache so paused virtual time never races real network I/O.
        let _ = dd.current_patch().await;
        let _ = dd.items().await;
        let repo = Arc::new(Repo::open(":memory:").unwrap());
        let fake = Fake::default();
        let crawler = Crawler::new(fake.clone(), repo.clone(), dd, cfg());
        Env {
            fake,
            repo,
            crawler,
            _server: server,
        }
    }

    async fn env() -> Env {
        setup(json!(["26.10.1", "26.9.1"])).await
    }

    #[tokio::test(start_paused = true)]
    async fn a_remake_is_seen_but_not_counted() {
        let e = env().await;
        e.repo
            .upsert_players(&[("p".into(), "DIAMOND".into())])
            .unwrap();
        let mut short = match_json("EUW1_1", 420, "26.10.1");
        short["info"]["gameDuration"] = json!(120);
        let mut early = match_json("EUW1_2", 420, "26.10.1");
        early["info"]["participants"][0]["gameEndedInEarlySurrender"] = json!(true);
        e.fake.with(|s| {
            s.ids.push_back(Ok(vec!["EUW1_1".into(), "EUW1_2".into()]));
            s.matches.insert("EUW1_1".into(), Ok(short));
            s.matches.insert("EUW1_2".into(), Ok(early));
        });
        assert_eq!(e.crawler.crawl_one_player().await.unwrap(), 0);
        assert!(e.repo.has_match("EUW1_1").unwrap());
        assert!(e.repo.has_match("EUW1_2").unwrap());
        assert_eq!(e.repo.match_count("26.10", Bracket::All).unwrap(), 0);
        assert!(!e.fake.calls().iter().any(|c| c.starts_with("timeline")));
    }

    #[tokio::test(start_paused = true)]
    async fn only_a_missing_match_is_given_up() {
        let e = env().await;
        e.repo
            .upsert_players(&[("p".into(), "DIAMOND".into())])
            .unwrap();
        e.fake.with(|s| {
            s.ids
                .push_back(Ok(vec!["EUW1_1".into(), "EUW1_2".into(), "EUW1_3".into()]));
            s.matches.insert("EUW1_1".into(), Err(503));
            s.matches.insert("EUW1_2".into(), Err(500));
            s.matches.insert("EUW1_3".into(), Err(404));
        });
        e.crawler.crawl_one_player().await.unwrap();
        assert!(!e.repo.has_match("EUW1_1").unwrap());
        assert!(!e.repo.has_match("EUW1_2").unwrap());
        assert!(e.repo.has_match("EUW1_3").unwrap());
    }

    /// A transferred player still lists games of their former platform.
    #[tokio::test(start_paused = true)]
    async fn games_of_another_platform_are_not_asked_for() {
        let e = env().await;
        e.repo
            .upsert_players(&[("p".into(), "DIAMOND".into())])
            .unwrap();
        e.fake.with(|s| {
            s.ids.push_back(Ok(vec!["EUN1_1".into(), "EUW1_2".into()]));
            s.matches
                .insert("EUW1_2".into(), Ok(match_json("EUW1_2", 420, "26.10.1")));
        });
        assert_eq!(e.crawler.crawl_one_player().await.unwrap(), 1);
        assert!(!e.fake.calls().iter().any(|c| c.contains("EUN1_1")));
    }

    #[tokio::test(start_paused = true)]
    async fn seed_stops_division_at_first_empty_page_and_upserts_players() {
        let e = env().await;
        e.fake.with(|s| {
            s.league
                .insert("CHALLENGER/I/1".into(), vec![entry("p1"), entry("p2")]);
            // Page 3 must never be requested once page 2 is empty.
            s.league.insert("CHALLENGER/I/3".into(), vec![entry("p3")]);
        });
        e.crawler.seed().await.unwrap();
        let calls = e.fake.calls();
        assert!(calls.contains(&"league CHALLENGER/I/2".to_string()));
        assert!(!calls.contains(&"league CHALLENGER/I/3".to_string()));
        // 2 for challenger + 1 per other division (3 apex + 7 tiers x 4).
        assert_eq!(calls.len(), 32, "{calls:?}");
        let mut seen = vec![];
        for at in 1..=2 {
            let p = e.repo.next_player().unwrap().unwrap();
            e.repo.mark_player_crawled(&p, at).unwrap();
            seen.push(p);
        }
        seen.sort();
        assert_eq!(seen, ["p1", "p2"]);
    }

    #[tokio::test(start_paused = true)]
    async fn crawl_one_player_stores_ranked_solo_and_skips_other_queue() {
        let e = env().await;
        e.repo
            .upsert_players(&[("p1".into(), "DIAMOND".into())])
            .unwrap();
        e.fake.with(|s| {
            s.ids
                .push_back(Ok(vec!["EUW1_1".into(), "EUW1_2".into(), "EUW1_3".into()]));
            s.matches
                .insert("EUW1_1".into(), Ok(match_json("EUW1_1", 420, "26.10.1.1")));
            s.matches
                .insert("EUW1_2".into(), Ok(match_json("EUW1_2", 440, "26.10.1.1")));
            // Old patch: seen but not stored.
            s.matches
                .insert("EUW1_3".into(), Ok(match_json("EUW1_3", 420, "25.1.1.1")));
        });
        let before = std::time::SystemTime::now();
        assert_eq!(e.crawler.crawl_one_player().await.unwrap(), 1);
        let secs = before
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;
        let start = e.fake.with(|s| s.start_times[0]);
        let lookback = 7 * 86_400;
        assert!((secs - lookback - 2..=secs - lookback + 5).contains(&start));
        assert_eq!(e.repo.match_count("26.10", Bracket::All).unwrap(), 1);
        assert!(e.repo.has_match("EUW1_2").unwrap());
        assert!(e.repo.has_match("EUW1_3").unwrap());
        assert_eq!(e.repo.ban_count("26.10", 11, Bracket::All).unwrap(), 1);
        assert_eq!(e.repo.ban_count("26.10", 22, Bracket::All).unwrap(), 1);
        assert_eq!(e.repo.patches().unwrap(), ["26.10"]);
        // 1 stored; the other queue and the old patch were skipped.
        assert_eq!(e.crawler.counters_handle().snapshot(), (1, 1, 2));
        assert_eq!(
            *e.crawler.status_handle().read().unwrap(),
            CrawlerStatus::Ok
        );
        // The player was marked crawled: a second pass has no one new to prefer,
        // and already-seen matches are not fetched again.
        e.fake.with(|s| s.ids.push_back(Ok(vec!["EUW1_1".into()])));
        assert_eq!(e.crawler.crawl_one_player().await.unwrap(), 0);
        let fetched = e
            .fake
            .calls()
            .iter()
            .filter(|c| c.starts_with("match "))
            .count();
        assert_eq!(fetched, 3);
    }

    #[tokio::test(start_paused = true)]
    async fn failing_match_is_marked_seen_and_cycle_goes_on() {
        let e = env().await;
        e.repo
            .upsert_players(&[("p1".into(), "DIAMOND".into())])
            .unwrap();
        e.fake.with(|s| {
            s.ids.push_back(Ok(vec!["EUW1_1".into(), "EUW1_2".into()]));
            s.matches.insert("EUW1_1".into(), Err(404));
            s.matches
                .insert("EUW1_2".into(), Ok(match_json("EUW1_2", 420, "26.10.1.1")));
        });
        assert_eq!(e.crawler.crawl_one_player().await.unwrap(), 1);
        assert!(e.repo.has_match("EUW1_1").unwrap());
        assert_eq!(
            *e.crawler.status_handle().read().unwrap(),
            CrawlerStatus::Ok
        );
    }

    #[tokio::test(start_paused = true)]
    async fn previous_patch_comes_from_known_patches_then_computed() {
        assert_eq!(
            allowed_patches("26.10", &["26.10".into(), "26.8".into()], 2),
            ["26.10", "26.8"]
        );
        assert_eq!(allowed_patches("26.10", &[], 2), ["26.10", "26.9"]);
        assert_eq!(allowed_patches("26.1", &[], 2), ["26.1"]);
        let known: Vec<String> = ["26.10", "26.9", "26.8", "26.7"].map(String::from).into();
        assert_eq!(allowed_patches("26.10", &known, 1), ["26.10"]);
        assert_eq!(
            allowed_patches("26.10", &known, 3),
            ["26.10", "26.9", "26.8"]
        );
    }

    #[tokio::test(start_paused = true)]
    async fn auth_error_pauses_ten_minutes() {
        let e = env().await;
        e.repo
            .upsert_players(&[("p1".into(), "DIAMOND".into())])
            .unwrap();
        e.fake.with(|s| s.ids.push_back(Err(401)));
        let status = e.crawler.status_handle();
        let fake = e.fake.clone();
        let cancel = CancellationToken::new();
        let task = tokio::spawn(e.crawler.run(cancel.clone()));
        tokio::time::sleep(Duration::from_secs(1)).await;
        assert_eq!(*status.read().unwrap(), CrawlerStatus::AuthError);
        let n = fake.calls().len();
        assert!(n > 0);
        tokio::time::sleep(Duration::from_secs(590)).await;
        assert_eq!(fake.calls().len(), n, "no riot call before 600 s");
        tokio::time::sleep(Duration::from_secs(20)).await;
        assert!(fake.calls().len() > n, "retries after 600 s");
        cancel.cancel();
        task.await.unwrap();
    }

    #[tokio::test(start_paused = true)]
    async fn rate_limited_then_continues() {
        let e = env().await;
        e.repo
            .upsert_players(&[("p1".into(), "DIAMOND".into())])
            .unwrap();
        e.fake.with(|s| {
            s.ids.push_back(Ok(vec!["EUW1_1".into(), "EUW1_2".into()]));
            s.matches.insert("EUW1_1".into(), Err(429));
            s.matches
                .insert("EUW1_2".into(), Ok(match_json("EUW1_2", 420, "26.10.1.1")));
        });
        assert_eq!(e.crawler.crawl_one_player().await.unwrap(), 1);
        assert_eq!(
            *e.crawler.status_handle().read().unwrap(),
            CrawlerStatus::RateLimited
        );
        // The rate-limited match was not marked seen: it is retried next time.
        assert!(!e.repo.has_match("EUW1_1").unwrap());
        e.fake.with(|s| {
            s.ids.push_back(Ok(vec!["EUW1_1".into()]));
            s.matches
                .insert("EUW1_1".into(), Ok(match_json("EUW1_1", 420, "26.10.1.1")));
        });
        assert_eq!(e.crawler.crawl_one_player().await.unwrap(), 1);
        assert_eq!(
            *e.crawler.status_handle().read().unwrap(),
            CrawlerStatus::Ok
        );
    }

    #[tokio::test(start_paused = true)]
    async fn unavailable_ddragon_does_not_crawl_or_prune_and_cancel_is_prompt() {
        let e = setup(json!([])).await; // empty versions -> empty patch
        e.repo
            .upsert_players(&[("p1".into(), "DIAMOND".into())])
            .unwrap();
        e.repo
            .insert_match("old", "20.1", Tier::Diamond, 1, &[], &[])
            .unwrap();
        let fake = e.fake.clone();
        let repo = e.repo.clone();
        let cancel = CancellationToken::new();
        let task = tokio::spawn(e.crawler.run(cancel.clone()));
        tokio::time::sleep(Duration::from_secs(30)).await;
        assert!(!fake.calls().iter().any(|c| c.starts_with("ids ")));
        assert_eq!(repo.patches().unwrap(), ["20.1"]);
        cancel.cancel();
        task.await.unwrap();
    }

    #[tokio::test(start_paused = true)]
    async fn a_crawled_match_keeps_its_dragon_soul_without_another_call() {
        let e = env().await;
        e.repo
            .upsert_players(&[("p1".into(), "DIAMOND".into())])
            .unwrap();
        e.fake.with(|s| {
            s.ids.push_back(Ok(vec!["EUW1_1".into()]));
            s.matches
                .insert("EUW1_1".into(), Ok(match_json("EUW1_1", 420, "26.10.1.1")));
        });
        assert_eq!(e.crawler.crawl_one_player().await.unwrap(), 1);
        let rows = e
            .repo
            .champion_souls("26.10", 103, hpl_shared::Role::Mid, Bracket::Diamond)
            .unwrap();
        assert_eq!(rows.iter().map(|r| r.games).sum::<u32>(), 1);
        assert_eq!(rows[0].element, "");
        let calls = e.fake.calls();
        assert_eq!(
            calls.iter().filter(|c| c.starts_with("timeline ")).count(),
            1
        );
    }

    #[test]
    fn purge_seen_removes_old_seen_matches_in_batches() {
        let repo = Repo::open(":memory:").unwrap();
        for i in 0..5 {
            repo.mark_match_seen(&format!("EUW1_{i}")).unwrap();
        }
        repo.insert_match("full", "26.10", Tier::Diamond, 1, &[], &[])
            .unwrap();
        purge_seen(&repo, 0, 2).unwrap(); // nothing older than the epoch
        assert!(repo.has_match("EUW1_0").unwrap());
        purge_seen(&repo, i64::MAX, 2).unwrap();
        assert!(!repo.has_match("EUW1_4").unwrap());
        assert!(repo.has_match("full").unwrap());
    }

    #[tokio::test(start_paused = true)]
    async fn run_seeds_prunes_crawls_and_idles_without_players() {
        let e = env().await;
        e.repo
            .insert_match("old", "20.1", Tier::Diamond, 1, &[], &[])
            .unwrap();
        // Newest known patch before the current one is kept as "previous".
        e.repo
            .insert_match("prev", "26.8", Tier::Diamond, 1, &[], &[])
            .unwrap();
        e.fake.with(|s| {
            s.league.insert("DIAMOND/I/1".into(), vec![entry("p1")]);
            s.ids.push_back(Ok(vec!["EUW1_1".into()]));
            s.matches
                .insert("EUW1_1".into(), Ok(match_json("EUW1_1", 420, "26.10.1.1")));
        });
        let status = e.crawler.status_handle();
        let repo = e.repo.clone();
        let cancel = CancellationToken::new();
        let task = tokio::spawn(e.crawler.run(cancel.clone()));
        tokio::time::sleep(Duration::from_secs(5)).await;
        assert_eq!(repo.patches().unwrap(), ["26.10", "26.8"]); // 20.1 pruned
        assert_eq!(*status.read().unwrap(), CrawlerStatus::Ok);
        cancel.cancel();
        tokio::time::timeout(Duration::from_secs(1), task)
            .await
            .unwrap()
            .unwrap();
    }

    #[test]
    fn divisions_cover_every_tier_top_down() {
        assert_eq!(DIVISIONS.len(), 31);
        assert_eq!(DIVISIONS[0], ("CHALLENGER", "I"));
        assert_eq!(DIVISIONS[30], ("IRON", "IV"));
        for t in hpl_shared::TIERS {
            let n = DIVISIONS.iter().filter(|(x, _)| *x == t.as_riot()).count();
            let apex = t >= Tier::Master;
            assert_eq!(n, if apex { 1 } else { 4 }, "{t:?}");
        }
        // Highest first: a seed cut short by an error still has the top tiers.
        let ranks: Vec<u8> = DIVISIONS
            .iter()
            .map(|(t, _)| Tier::from_riot(t).unwrap().rank())
            .collect();
        assert!(ranks.windows(2).all(|w| w[0] >= w[1]), "{ranks:?}");
    }

    #[tokio::test(start_paused = true)]
    async fn seed_stores_each_player_tier() {
        let e = env().await;
        e.fake.with(|s| {
            s.league
                .insert("GOLD/II/1".into(), vec![entry_in("g", "GOLD")]);
            s.league
                .insert("IRON/IV/1".into(), vec![entry_in("i", "IRON")]);
        });
        e.crawler.seed().await.unwrap();
        assert!(e.fake.calls().contains(&"league IRON/IV/1".to_string()));
        assert_eq!(
            e.repo.next_player_in(Tier::Gold).unwrap().as_deref(),
            Some("g")
        );
        assert_eq!(
            e.repo.next_player_in(Tier::Iron).unwrap().as_deref(),
            Some("i")
        );
    }

    #[tokio::test(start_paused = true)]
    async fn match_gets_the_tier_of_the_crawled_player() {
        let e = env().await;
        e.repo
            .upsert_players(&[("g".into(), "GOLD".into())])
            .unwrap();
        e.fake.with(|s| {
            s.ids.push_back(Ok(vec!["EUW1_1".into()]));
            s.matches
                .insert("EUW1_1".into(), Ok(match_json("EUW1_1", 420, "26.10.1.1")));
        });
        assert_eq!(e.crawler.crawl_one_player().await.unwrap(), 1);
        assert_eq!(e.repo.match_count("26.10", Bracket::All).unwrap(), 1);
        assert_eq!(e.repo.match_count("26.10", Bracket::Gold).unwrap(), 1);
        assert_eq!(e.repo.match_count("26.10", Bracket::Platinum).unwrap(), 0);
        assert_eq!(e.repo.ban_count("26.10", 11, Bracket::Gold).unwrap(), 1);
        assert_eq!(e.repo.ban_count("26.10", 11, Bracket::Platinum).unwrap(), 0);
    }

    fn crawled(e: &Env) -> Vec<String> {
        e.fake
            .calls()
            .into_iter()
            .filter_map(|c| c.strip_prefix("ids ").map(String::from))
            .collect()
    }

    fn league_calls(e: &Env) -> Vec<String> {
        e.fake
            .calls()
            .into_iter()
            .filter_map(|c| c.strip_prefix("league ").map(String::from))
            .collect()
    }

    #[tokio::test(start_paused = true)]
    async fn crawl_rotates_tiers_so_a_big_tier_never_starves_a_small_one() {
        let e = env().await;
        // Many never-crawled iron players, one master already crawled once:
        // least-recently-crawled alone would crawl every iron player first.
        let iron: Vec<(String, String)> = (0..40)
            .map(|i| (format!("iron{i:02}"), "IRON".to_string()))
            .collect();
        e.repo.upsert_players(&iron).unwrap();
        e.repo
            .upsert_players(&[("m".into(), "MASTER".into())])
            .unwrap();
        e.repo.mark_player_crawled("m", 1).unwrap();
        for _ in 0..4 {
            e.crawler.crawl_one_player().await.unwrap();
        }
        let crawled = crawled(&e);
        assert!(crawled.contains(&"m".to_string()), "{crawled:?}");
        assert!(crawled.iter().any(|p| p.starts_with("iron")), "{crawled:?}");
    }

    #[test]
    fn tier_weights_favour_diamond_and_above_and_cover_every_tier() {
        let total: usize = TIER_WEIGHTS.iter().map(|(_, w)| w).sum();
        let high: usize = TIER_WEIGHTS
            .iter()
            .filter(|(t, _)| *t >= Tier::Diamond)
            .map(|(_, w)| w)
            .sum();
        assert!(high * 100 >= total * 40, "Diamond+ = {high}/{total}");
        for t in hpl_shared::TIERS {
            let w = TIER_WEIGHTS.iter().find(|(x, _)| *x == t).unwrap().1;
            assert!(w >= 1, "{t:?}");
        }
        let schedule = tier_schedule();
        assert_eq!(schedule.len(), total);
        assert_eq!(schedule[0], Tier::Diamond, "heaviest tier first");
        for (t, w) in TIER_WEIGHTS {
            assert_eq!(schedule.iter().filter(|x| **x == t).count(), w, "{t:?}");
        }
        // Spread out: no tier twice in a row.
        assert!(schedule.windows(2).all(|w| w[0] != w[1]), "{schedule:?}");
    }

    #[tokio::test(start_paused = true)]
    async fn crawl_follows_the_tier_weights() {
        let e = env().await;
        let players: Vec<(String, String)> = hpl_shared::TIERS
            .iter()
            .map(|t| (t.as_riot().to_lowercase(), t.as_riot().to_string()))
            .collect();
        e.repo.upsert_players(&players).unwrap();
        let total: usize = TIER_WEIGHTS.iter().map(|(_, w)| w).sum();
        for _ in 0..total {
            e.crawler.crawl_one_player().await.unwrap();
        }
        let crawled = crawled(&e);
        for (t, w) in TIER_WEIGHTS {
            let name = t.as_riot().to_lowercase();
            let n = crawled.iter().filter(|p| **p == name).count();
            assert_eq!(n, w, "{t:?}: {crawled:?}");
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_failing_division_does_not_abort_the_seed_and_is_retried_later() {
        let e = env().await;
        e.fake.with(|s| {
            s.league.insert(
                "GRANDMASTER/I/1".into(),
                vec![entry_in("gm", "GRANDMASTER")],
            );
            s.league
                .insert("IRON/IV/1".into(), vec![entry_in("i", "IRON")]);
            s.league_errs
                .insert("GRANDMASTER/I/1".into(), VecDeque::from([500]));
            // Always failing: given up after SEED_MAX_FAILURES.
            s.league_errs
                .insert("GOLD/II/1".into(), VecDeque::from([504; 10]));
        });
        assert!(e.crawler.seed().await.unwrap(), "round completed");
        let calls = league_calls(&e);
        // Divisions after the failing one went on.
        let first_retry = calls.iter().rposition(|c| c == "GRANDMASTER/I/1").unwrap();
        assert!(calls[..first_retry].contains(&"IRON/IV/1".to_string()));
        assert_eq!(calls.iter().filter(|c| *c == "GRANDMASTER/I/1").count(), 2);
        assert_eq!(
            calls.iter().filter(|c| *c == "GOLD/II/1").count(),
            SEED_MAX_FAILURES as usize
        );
        assert_eq!(calls.iter().filter(|c| *c == "CHALLENGER/I/1").count(), 1);
        assert_eq!(
            e.repo.next_player_in(Tier::Grandmaster).unwrap().as_deref(),
            Some("gm")
        );
        assert_eq!(
            e.repo.next_player_in(Tier::Iron).unwrap().as_deref(),
            Some("i")
        );
        assert!(!e.crawler.seeding());
    }

    #[tokio::test(start_paused = true)]
    async fn rate_limited_seed_resumes_at_the_same_page_not_from_the_top() {
        let e = env().await;
        e.fake.with(|s| {
            s.league
                .insert("DIAMOND/I/1".into(), vec![entry_in("d1", "DIAMOND")]);
            s.league
                .insert("DIAMOND/I/2".into(), vec![entry_in("d2", "DIAMOND")]);
            s.league_errs
                .insert("DIAMOND/I/2".into(), VecDeque::from([429]));
        });
        assert!(!e.crawler.seed().await.unwrap(), "stopped on the 429");
        assert!(e.crawler.seeding(), "round kept");
        assert_eq!(
            *e.crawler.status_handle().read().unwrap(),
            CrawlerStatus::RateLimited
        );
        let before = league_calls(&e).len();
        // The next steps of the same round (as `cycle` does).
        assert!(!e.crawler.seed_step(usize::MAX).await.unwrap());
        assert!(!e.crawler.seeding());
        let after = league_calls(&e)[before..].to_vec();
        assert_eq!(after[0], "DIAMOND/I/2", "resumes at the failed page");
        assert!(!after.contains(&"CHALLENGER/I/1".to_string()), "{after:?}");
        assert!(e.repo.next_player_in(Tier::Diamond).unwrap().is_some());
    }

    #[tokio::test(start_paused = true)]
    async fn cycle_seeds_a_few_divisions_then_crawls() {
        let e = env().await;
        e.repo
            .upsert_players(&[("d".into(), "DIAMOND".into())])
            .unwrap();
        let mut sched = Schedule {
            last_seed: None,
            last_prune: None,
        };
        e.crawler.cycle(&mut sched).await;
        assert_eq!(league_calls(&e).len(), SEED_DIVISIONS_PER_STEP);
        assert_eq!(crawled(&e), ["d"], "a player crawled in the same step");
        assert!(e.crawler.seeding());
        // The rest of the round over the next steps; not restarted while due.
        let steps = DIVISIONS.len().div_ceil(SEED_DIVISIONS_PER_STEP);
        for _ in 1..steps {
            e.crawler.cycle(&mut sched).await;
        }
        assert!(!e.crawler.seeding());
        assert_eq!(league_calls(&e).len(), DIVISIONS.len());
        assert_eq!(crawled(&e).len(), steps);
    }

    #[tokio::test(start_paused = true)]
    async fn crawled_matches_leave_no_summary_behind() {
        let e = env().await;
        e.repo
            .upsert_players(&[("p1".into(), "DIAMOND".into())])
            .unwrap();
        let mut full: Value =
            serde_json::from_str(include_str!("../../tests/fixtures/match_full.json")).unwrap();
        full["metadata"]["matchId"] = json!("EUW1_7");
        e.fake.with(|s| {
            s.ids.push_back(Ok(vec!["EUW1_7".into()]));
            s.matches.insert("EUW1_7".into(), Ok(full));
        });
        e.crawler.crawl_one_player().await.unwrap();
        assert_eq!(e.repo.match_summary("EUW1_7").unwrap(), None);
    }

    #[tokio::test(start_paused = true)]
    async fn a_crawled_match_feeds_the_studio_without_another_call() {
        use hpl_shared::{StudioBy, StudioMetric};
        let e = env().await;
        e.repo
            .upsert_players(&[("p1".into(), "DIAMOND".into())])
            .unwrap();
        let mut full: Value =
            serde_json::from_str(include_str!("../../tests/fixtures/match_full.json")).unwrap();
        full["metadata"]["matchId"] = json!("EUW1_7");
        e.fake.with(|s| {
            s.ids.push_back(Ok(vec!["EUW1_7".into()]));
            s.matches.insert("EUW1_7".into(), Ok(full));
        });
        e.crawler.crawl_one_player().await.unwrap();
        let patch = e.repo.patches().unwrap().remove(0);
        let rows = e
            .repo
            .studio_sums(
                &patch,
                StudioMetric::Kills,
                StudioBy::Champion,
                None,
                (0, 9),
            )
            .unwrap();
        assert!(!rows.is_empty() && rows.iter().all(|r| r.games == 1));
        let calls = e.fake.calls();
        assert_eq!(
            calls.iter().filter(|c| c.contains("EUW1_7")).count(),
            2,
            "{calls:?}"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_crawled_match_keeps_its_ladder_players_without_another_call() {
        let e = env().await;
        e.repo
            .upsert_players(&[("p1".into(), "DIAMOND".into())])
            .unwrap();
        let mut full: Value =
            serde_json::from_str(include_str!("../../tests/fixtures/match_full.json")).unwrap();
        full["metadata"]["matchId"] = json!("EUW1_7");
        let apex = full["info"]["participants"][0]["puuid"]
            .as_str()
            .unwrap()
            .to_string();
        let champion = full["info"]["participants"][0]["championId"]
            .as_u64()
            .unwrap() as u32;
        e.repo
            .replace_ladder_tier(
                hpl_shared::LadderQueue::Solo,
                Tier::Challenger,
                &[crate::db::LadderRow {
                    puuid: apex.clone(),
                    tier: Tier::Challenger,
                    lp: 1,
                    wins: 1,
                    losses: 1,
                }],
                1,
                0,
            )
            .unwrap();
        e.fake.with(|s| {
            s.ids.push_back(Ok(vec!["EUW1_7".into()]));
            s.matches.insert("EUW1_7".into(), Ok(full));
        });
        e.crawler.crawl_one_player().await.unwrap();
        let rows = e.repo.apex_counts(None, 1).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(
            (rows[0].puuid.clone(), rows[0].champion_id),
            (apex, champion)
        );
        let calls = e.fake.calls();
        assert_eq!(
            calls.iter().filter(|c| c.contains("EUW1_7")).count(),
            2,
            "{calls:?}"
        );
    }

    /// The same database and Riot API, as the process of the next deploy sees them.
    fn restarted(e: &Env) -> Crawler<Fake> {
        Crawler::new(
            e.fake.clone(),
            e.repo.clone(),
            e.crawler.ddragon.clone(),
            cfg(),
        )
    }

    #[tokio::test(start_paused = true)]
    async fn a_restart_resumes_the_seed_round_where_it_stopped() {
        let e = env().await;
        let mut sched = e.crawler.resume();
        e.crawler.cycle(&mut sched).await;
        let before = league_calls(&e).len();
        let next = restarted(&e);
        let mut sched = next.resume();
        next.cycle(&mut sched).await;
        let after = league_calls(&e)[before..].to_vec();
        let (tier, division) = DIVISIONS[SEED_DIVISIONS_PER_STEP];
        assert_eq!(after[0], format!("{tier}/{division}/1"), "{after:?}");
        assert_eq!(after.len(), SEED_DIVISIONS_PER_STEP);
    }

    #[tokio::test(start_paused = true)]
    async fn a_restart_does_not_redo_a_round_for_six_hours() {
        let e = env().await;
        let mut sched = e.crawler.resume();
        for _ in 0..DIVISIONS.len().div_ceil(SEED_DIVISIONS_PER_STEP) {
            e.crawler.cycle(&mut sched).await;
        }
        assert_eq!(league_calls(&e).len(), DIVISIONS.len());
        let next = restarted(&e);
        let mut sched = next.resume();
        next.cycle(&mut sched).await;
        assert_eq!(league_calls(&e).len(), DIVISIONS.len(), "no new round");
        tokio::time::advance(SEED_INTERVAL).await;
        next.cycle(&mut sched).await;
        assert_eq!(
            league_calls(&e).len(),
            DIVISIONS.len() + SEED_DIVISIONS_PER_STEP
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_round_older_than_six_hours_or_unreadable_starts_over() {
        for saved in [
            format!(
                r#"{{"startedAt":{},"tasks":[[30,1,0]]}}"#,
                now_secs() - 7 * 3600
            ),
            "not json".to_string(),
        ] {
            let e = env().await;
            e.repo.set_crawler_state("seed", &saved).unwrap();
            let mut sched = e.crawler.resume();
            e.crawler.cycle(&mut sched).await;
            assert_eq!(league_calls(&e).len(), SEED_DIVISIONS_PER_STEP, "{saved}");
        }
    }

    /// A player to crawl and a crawler that has made enough solo calls for
    /// the modes to have their whole budget.
    async fn mode_env(aram: &[&str], queue: u32) -> Env {
        let e = env().await;
        e.repo
            .upsert_players(&[("p1".into(), "DIAMOND".into())])
            .unwrap();
        for _ in 0..100 {
            e.crawler.mode_budget.note_solo();
        }
        e.fake.with(|s| {
            s.mode_ids.insert(
                450,
                VecDeque::from([Ok(aram.iter().map(|id| id.to_string()).collect())]),
            );
            for id in aram {
                s.matches
                    .insert(id.to_string(), Ok(crate::modes::tests::game(queue)));
            }
        });
        e
    }

    fn counted(e: &Env, prefix: &str) -> usize {
        e.fake
            .calls()
            .iter()
            .filter(|c| c.starts_with(prefix))
            .count()
    }

    #[tokio::test(start_paused = true)]
    async fn an_aram_game_is_counted_apart_from_the_solo_tables() {
        let e = mode_env(&["EUW1_9"], 450).await;
        e.crawler.crawl_one_player().await.unwrap();
        assert_eq!(counted(&e, "modeids 450 p1"), 1);
        assert_eq!(counted(&e, "timeline"), 0);
        assert_eq!(
            e.repo.mode_totals(GameMode::Aram, "26.10").unwrap().0,
            1,
            "{:?}",
            e.fake.calls()
        );
        assert!(!e.repo.has_match("EUW1_9").unwrap());
        assert!(e.repo.patches().unwrap().is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn a_mode_game_already_seen_costs_no_call() {
        let e = mode_env(&["EUW1_9"], 450).await;
        e.crawler.crawl_one_player().await.unwrap();
        e.fake.with(|s| {
            s.mode_ids
                .insert(450, VecDeque::from([Ok(vec!["EUW1_9".into()])]));
        });
        e.crawler.crawl_one_player().await.unwrap();
        assert_eq!(counted(&e, "match EUW1_9"), 1);
        assert_eq!(counted(&e, "modeids 450"), 2);
    }

    #[tokio::test(start_paused = true)]
    async fn arena_games_are_refused_and_not_read_twice() {
        let e = mode_env(&["EUW1_9"], 1700).await;
        e.crawler.crawl_one_player().await.unwrap();
        assert!(e.repo.has_mode_match("EUW1_9").unwrap());
        assert_eq!(e.repo.mode_totals(GameMode::Aram, "26.10").unwrap().0, 0);
        assert!(e
            .repo
            .mode_picks(GameMode::Aram, "26.10", None, None)
            .unwrap()
            .is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn two_aram_turns_for_one_flex() {
        let e = mode_env(&[], 450).await;
        for _ in 0..6 {
            e.crawler.crawl_one_player().await.unwrap();
        }
        let queues: Vec<String> = e
            .fake
            .calls()
            .iter()
            .filter_map(|c| c.strip_prefix("modeids "))
            .map(|c| c.replace(" p1", ""))
            .collect();
        assert_eq!(queues, ["450", "450", "440", "450", "450", "440"]);
    }

    #[tokio::test(start_paused = true)]
    async fn a_429_stops_the_mode_pass_and_keeps_the_game_for_later() {
        let e = mode_env(&["EUW1_8", "EUW1_9"], 450).await;
        e.fake.with(|s| {
            s.matches.insert("EUW1_8".into(), Err(429));
        });
        e.crawler.crawl_one_player().await.unwrap();
        assert_eq!(counted(&e, "match EUW1_9"), 0);
        assert!(!e.repo.has_mode_match("EUW1_8").unwrap());
        assert_eq!(
            *e.crawler.status_handle().read().unwrap(),
            CrawlerStatus::RateLimited
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_zero_share_makes_no_mode_call() {
        let server_env = mode_env(&["EUW1_9"], 450).await;
        let mut off = cfg();
        off.modes_share_percent = 0;
        let fake = server_env.fake.clone();
        let crawler = Crawler::new(
            fake,
            server_env.repo.clone(),
            server_env.crawler.ddragon.clone(),
            off,
        );
        for _ in 0..100 {
            crawler.mode_budget.note_solo();
        }
        crawler.crawl_one_player().await.unwrap();
        assert_eq!(counted(&server_env, "modeids"), 0);
    }

    #[tokio::test(start_paused = true)]
    async fn the_modes_stay_within_their_cap_of_calls() {
        let ids: Vec<String> = (0..20).map(|i| format!("EUW1_{i}")).collect();
        let e = mode_env(&ids.iter().map(String::as_str).collect::<Vec<_>>(), 450).await;
        e.crawler.crawl_one_player().await.unwrap();
        // One list and seven games: the eight calls of a two-minute window.
        assert_eq!(counted(&e, "modeids") + counted(&e, "match "), 8);
        let (aram, flex) = e.crawler.counters.mode_calls();
        assert_eq!((aram, flex), (8, 0));
    }

    /// The steady state: a mode call only every nine solo calls or so, never
    /// several at once. Lists must still end up as stored games.
    #[tokio::test(start_paused = true)]
    async fn games_are_collected_when_only_one_call_is_free_at_a_time() {
        let e = env().await;
        e.repo
            .upsert_players(&[("p1".into(), "DIAMOND".into())])
            .unwrap();
        let ids: Vec<String> = (0..5).map(|i| format!("EUW1_{i}")).collect();
        e.fake.with(|s| {
            s.mode_ids
                .insert(450, (0..20).map(|_| Ok(ids.clone())).collect());
            for id in &ids {
                s.matches
                    .insert(id.clone(), Ok(crate::modes::tests::game(450)));
            }
        });
        // Each pass makes one solo call (an empty list).
        for _ in 0..80 {
            e.crawler.crawl_one_player().await.unwrap();
        }
        assert_eq!(
            e.repo.mode_totals(GameMode::Aram, "26.10").unwrap().0,
            5,
            "{:?}",
            e.crawler.counters.mode_calls()
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_game_refused_by_a_429_is_read_at_the_next_pass_without_a_new_list() {
        let e = mode_env(&["EUW1_8"], 450).await;
        e.fake.with(|s| {
            s.matches.insert("EUW1_8".into(), Err(429));
        });
        e.crawler.crawl_one_player().await.unwrap();
        e.fake.with(|s| {
            s.matches
                .insert("EUW1_8".into(), Ok(crate::modes::tests::game(450)));
        });
        e.crawler.crawl_one_player().await.unwrap();
        assert_eq!(e.repo.mode_totals(GameMode::Aram, "26.10").unwrap().0, 1);
        assert_eq!(counted(&e, "modeids"), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn a_server_error_does_not_discard_a_mode_game_but_a_404_does() {
        let e = mode_env(&["EUW1_8", "EUW1_9"], 450).await;
        e.fake.with(|s| {
            s.matches.insert("EUW1_8".into(), Err(500));
            s.matches.insert("EUW1_9".into(), Err(404));
        });
        e.crawler.crawl_one_player().await.unwrap();
        assert!(!e.repo.has_mode_match("EUW1_8").unwrap());
        assert!(e.repo.has_mode_match("EUW1_9").unwrap());
        // Listed again by another player, it is read then.
        e.fake.with(|s| {
            s.mode_ids
                .insert(450, VecDeque::from([Ok(vec!["EUW1_8".into()])]));
            s.matches
                .insert("EUW1_8".into(), Ok(crate::modes::tests::game(450)));
        });
        e.crawler.crawl_one_player().await.unwrap();
        assert_eq!(e.repo.mode_totals(GameMode::Aram, "26.10").unwrap().0, 1);
    }

    #[tokio::test(start_paused = true)]
    async fn a_game_of_a_newer_patch_is_left_to_be_read_again() {
        let e = env().await;
        e.repo
            .upsert_players(&[("p".into(), "DIAMOND".into())])
            .unwrap();
        e.fake.with(|s| {
            s.ids.push_back(Ok(vec!["EUW1_1".into()]));
            s.matches
                .insert("EUW1_1".into(), Ok(match_json("EUW1_1", 420, "26.11.1")));
        });
        assert_eq!(e.crawler.crawl_one_player().await.unwrap(), 0);
        assert!(!e.repo.has_match("EUW1_1").unwrap());
    }
}
