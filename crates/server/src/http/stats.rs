//! Champion statistics and server metadata routes.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use hpl_shared::{
    Bracket, CallsPerUsage, ChampionStats, CrawlerInfo, CrawlerStatus, MetaResponse,
    PendingPlayers, Role, ServerAlert, Tier, TierRange, BRACKETS,
};
use serde_json::json;

use super::{ApiError, AppDeps};
use crate::aggregate::{aggregate, AggContext};
use crate::db::Repo;
use crate::ddragon::DDragon;
use crate::time::rfc3339_from_millis;

const CACHE_TTL: Duration = Duration::from_secs(15 * 60);
/// Games against the lane opponent needed to show their build instead of the
/// champion's usual one.
const MIN_MATCHUP_GAMES: usize = 30;

pub fn routes() -> Router<AppDeps> {
    Router::new()
        .route("/meta", get(meta))
        .route("/stats/{champion_id}", get(stats))
}

fn patch_key(p: &str) -> Option<(u32, u32)> {
    let (a, b) = p.split_once('.')?;
    Some((a.parse().ok()?, b.parse().ok()?))
}

/// Newest known patch older than `current`.
fn previous_patch(current: &str, known: &[String]) -> Option<String> {
    let cur = patch_key(current)?;
    known
        .iter()
        .filter(|p| patch_key(p).is_some_and(|k| k < cur))
        .max_by_key(|p| patch_key(p))
        .cloned()
}

type CacheKey = (String, u32, Role, TierRange);
type Cache = Mutex<HashMap<CacheKey, (Instant, ChampionStats)>>;
/// Cached part of the home answer.
pub struct HomeCached {
    pub patch: String,
    pub previous_patch: Option<String>,
    pub matches: u64,
    pub total_matches: u64,
    pub meta: crate::home::HomeMeta,
}

pub struct StatsService {
    repo: Arc<Repo>,
    ddragon: Arc<DDragon>,
    min_games: u32,
    cache: Arc<Cache>,
    flights: crate::flights::Flights,
    /// Current patch the cache was last purged for.
    purged_for: Arc<Mutex<String>>,
    /// Tier list answers (see `meta.rs`).
    pub tierlists: crate::tierlist::TtlCache<hpl_shared::TierListResponse>,
    /// `/v1/home` answers, without the crawler part (always fresh).
    pub homes: crate::tierlist::TtlCache<HomeCached>,
    /// Champion pages (see `champion.rs`).
    pub champions: super::champion::ChampionCaches,
}

impl StatsService {
    pub fn new(repo: Arc<Repo>, ddragon: Arc<DDragon>, min_games: u32) -> Self {
        Self {
            repo,
            ddragon,
            min_games,
            cache: Arc::new(Mutex::new(HashMap::new())),
            flights: Default::default(),
            purged_for: Arc::new(Mutex::new(String::new())),
            tierlists: Default::default(),
            homes: Default::default(),
            champions: Default::default(),
        }
    }

    pub async fn get(
        &self,
        champion_id: u32,
        role: Option<Role>,
        bracket: TierRange,
    ) -> Result<Option<ChampionStats>, ApiError> {
        let current = self
            .ddragon
            .current_patch()
            .await
            .map_err(|_| ApiError::Unavailable)?;
        if current.is_empty() {
            return Err(ApiError::Unavailable);
        }
        // Identical requests queue here; those behind find the answer cached.
        let turn = self
            .flights
            .turn(&format!("{current}|{champion_id}|{role:?}|{bracket:?}"))
            .await;
        // SQLite is synchronous: run the queries off the async workers.
        let repo = self.repo.clone();
        let cache = self.cache.clone();
        let purged_for = self.purged_for.clone();
        let min_games = self.min_games;
        tokio::task::spawn_blocking(move || {
            let _turn = turn;
            let of = |role| {
                compute(
                    &repo,
                    &cache,
                    &purged_for,
                    min_games,
                    current.clone(),
                    champion_id,
                    role,
                    bracket,
                )
            };
            let found = of(role)?;
            // A lane he hardly ever plays: a handful of games is no build.
            match &found {
                Some(stats) => match usual_instead(stats) {
                    Some(usual) => of(Some(usual)),
                    None => Ok(found),
                },
                None if role.is_some() => Ok(of(None)?.filter(|s| s.games >= RARE_GAMES)),
                None => Ok(None),
            }
        })
        .await?
    }

    /// Puts in `stats` the build played against the lane opponent among
    /// `enemies` (the one whose usual lane is ours), when enough games exist.
    /// `chosen`: the player named him himself, his usual lane does not matter.
    pub async fn against(
        &self,
        stats: ChampionStats,
        enemies: Vec<u32>,
        chosen: bool,
        bracket: TierRange,
    ) -> Result<ChampionStats, ApiError> {
        let repo = self.repo.clone();
        tokio::task::spawn_blocking(move || versus(&repo, stats, &enemies, chosen, bracket)).await?
    }
}

/// Under this many games, and this share of the champion's, a lane says nothing.
const RARE_GAMES: u32 = 50;
const RARE_SHARE: f64 = 0.05;

/// The champion's usual lane when the one asked is too rare; the answer's
/// `role` then tells which it is.
fn usual_instead(stats: &ChampionStats) -> Option<Role> {
    let usual = stats.role_share.iter().max_by_key(|r| r.games)?;
    let share = stats.role_share.iter().find(|r| r.role == stats.role);
    let rare = stats.games < RARE_GAMES && share.is_none_or(|r| r.share < RARE_SHARE);
    (rare && usual.role != stats.role && usual.games >= RARE_GAMES).then_some(usual.role)
}

fn versus(
    repo: &Repo,
    mut stats: ChampionStats,
    enemies: &[u32],
    chosen: bool,
    bracket: TierRange,
) -> Result<ChampionStats, ApiError> {
    let mut opponent: Option<(u32, u32)> = None;
    if let (true, [enemy]) = (chosen, enemies) {
        opponent = Some((*enemy, 0));
    }
    for &enemy in enemies.iter().filter(|_| !chosen) {
        let lanes = repo.role_counts(&stats.patch, enemy, bracket)?;
        if let Some(&(role, games)) = lanes.iter().max_by_key(|(_, games)| *games) {
            if role == stats.role && opponent.is_none_or(|(_, most)| games > most) {
                opponent = Some((enemy, games));
            }
        }
    }
    let Some((opponent, _)) = opponent else {
        return Ok(stats);
    };
    let rows = repo.builds_against(
        &stats.patch,
        stats.champion_id,
        stats.role,
        bracket,
        opponent,
    )?;
    if rows.len() < MIN_MATCHUP_GAMES {
        return Ok(stats);
    }
    // Only the build of these games is kept: rates and counts stay general.
    let ctx = AggContext {
        champion_id: stats.champion_id,
        role: stats.role,
        from_previous_patch: stats.from_previous_patch,
        bracket,
        min_games: 0,
        match_count: rows.len() as u64,
        ban_count: 0,
        patch: stats.patch.clone(),
    };
    if let Some(duel) = aggregate(&rows, &ctx) {
        stats.runes = duel.runes;
        stats.spells = duel.spells;
        stats.start_items = duel.start_items;
        stats.core_items = duel.core_items;
        stats.core_baseline = duel.core_baseline;
        stats.core_timings_min = duel.core_timings_min;
        stats.boots = duel.boots;
        stats.skill_path = duel.skill_path;
        stats.skill_max_order = duel.skill_max_order;
        stats.rune_variants = duel.rune_variants;
        stats.core_variants = duel.core_variants;
        stats.builds = duel.builds;
        stats.versus = Some(hpl_shared::Versus {
            champion_id: opponent,
            games: duel.games,
            all_ranks: None,
        });
    }
    Ok(stats)
}

fn cached(cache: &Cache, key: &CacheKey) -> Option<ChampionStats> {
    let cache = cache.lock().unwrap_or_else(|e| e.into_inner());
    cache
        .get(key)
        .filter(|(at, _)| at.elapsed() < CACHE_TTL)
        .map(|(_, s)| s.clone())
}

/// Drops the entries of patches that are neither current nor previous.
fn purge_cache<V>(
    cache: &Mutex<HashMap<CacheKey, (Instant, V)>>,
    current: &str,
    previous: Option<&str>,
) {
    cache
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .retain(|(patch, ..), _| patch == current || Some(patch.as_str()) == previous);
}

/// Purges the cache once per new current patch; true when it ran.
fn purge_if_patch_changed<V>(
    cache: &Mutex<HashMap<CacheKey, (Instant, V)>>,
    purged_for: &Mutex<String>,
    current: &str,
    previous: Option<&str>,
) -> bool {
    let mut last = purged_for.lock().unwrap_or_else(|e| e.into_inner());
    if *last == current {
        return false;
    }
    purge_cache(cache, current, previous);
    *last = current.to_string();
    true
}

#[allow(clippy::too_many_arguments)]
fn compute(
    repo: &Repo,
    cache: &Cache,
    purged_for: &Mutex<String>,
    min_games: u32,
    current: String,
    champion_id: u32,
    role: Option<Role>,
    bracket: TierRange,
) -> Result<Option<ChampionStats>, ApiError> {
    let previous = previous_patch(&current, &repo.patches()?);
    // Only when the current patch changes, not on every request.
    if purge_if_patch_changed(cache, purged_for, &current, previous.as_deref()) {
        tracing::debug!("cache des stats purgé pour le patch {current}");
    }

    let role = match role {
        Some(r) => r,
        None => {
            // A few games (a new patch) do not say where the champion is
            // played: the previous patch does, when it has the champion.
            let played: u32 = repo
                .role_counts(&current, champion_id, bracket)?
                .iter()
                .map(|(_, n)| n)
                .sum();
            let mut found = match &previous {
                Some(prev) if played < min_games => {
                    repo.most_played_role(prev, champion_id, bracket)?
                }
                _ => None,
            };
            if found.is_none() {
                found = repo.most_played_role(&current, champion_id, bracket)?;
            }
            if found.is_none() {
                if let Some(prev) = &previous {
                    found = repo.most_played_role(prev, champion_id, bracket)?;
                }
            }
            match found {
                Some(r) => r,
                None => return Ok(None),
            }
        }
    };

    let key = (current.clone(), champion_id, role, bracket);
    if let Some(hit) = cached(cache, &key) {
        return Ok(Some(hit));
    }

    let mut patch = current;
    let mut from_previous = false;
    let mut rows = repo.builds_for(&patch, champion_id, Some(role), bracket)?;
    if rows.len() < min_games as usize {
        if let Some(prev) = previous {
            let prev_rows = repo.builds_for(&prev, champion_id, Some(role), bracket)?;
            if prev_rows.len() > rows.len() {
                rows = prev_rows;
                patch = prev;
                from_previous = true;
            }
        }
    }
    let ctx = AggContext {
        champion_id,
        role,
        from_previous_patch: from_previous,
        bracket,
        min_games,
        match_count: repo.match_count(&patch, bracket)?,
        ban_count: repo.ban_count(&patch, champion_id, bracket)?,
        patch,
    };
    let Some(mut stats) = aggregate(&rows, &ctx) else {
        return Ok(None);
    };
    let counts = repo.role_counts(&stats.patch, champion_id, bracket)?;
    let total: u32 = counts.iter().map(|(_, n)| n).sum();
    stats.role_share = counts
        .into_iter()
        .map(|(role, games)| hpl_shared::RoleShare {
            role,
            games,
            share: f64::from(games) / f64::from(total.max(1)),
        })
        .collect();
    cache
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(key, (Instant::now(), stats.clone()));
    Ok(Some(stats))
}

async fn stats(
    State(deps): State<AppDeps>,
    Path(champion_id): Path<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<ChampionStats>, Response> {
    let champion_id: u32 = champion_id
        .parse()
        .map_err(|_| ApiError::BadRequest.into_response())?;
    let role = match q.get("role") {
        None => None,
        Some(r) => Some(
            serde_json::from_value::<Role>(serde_json::Value::String(r.clone()))
                .map_err(|_| ApiError::BadRequest.into_response())?,
        ),
    };
    // Minimum rank bracket; absent = DIAMOND, what every server served before
    // the brackets existed (apps installed earlier send no `tier`).
    let min = match q.get("tier") {
        None => Bracket::Diamond,
        Some(t) => Bracket::parse(t).ok_or_else(|| ApiError::BadRequest.into_response())?,
    };
    // Optional highest tier included (`max=GOLD`); absent = no upper bound.
    let max = match q.get("max") {
        None => None,
        Some(t) => match Tier::from_riot(t) {
            Some(t) if t >= min.min_tier() => Some(t),
            _ => return Err(ApiError::BadRequest.into_response()),
        },
    };
    let bracket = TierRange { min, max };
    // Enemy champions picked, for the build against the one in this lane.
    let enemies = match q.get("vs") {
        None => Vec::new(),
        Some(list) => {
            let ids = list
                .split(',')
                .map(|id| id.parse::<u32>().ok().filter(|&id| id != 0))
                .collect::<Option<Vec<_>>>()
                .filter(|ids| ids.len() <= 5);
            ids.ok_or_else(|| ApiError::BadRequest.into_response())?
        }
    };
    // The one enemy named by the player (`chosen=1`, absent from older clients).
    let chosen = q.get("chosen").is_some_and(|v| v == "1") && enemies.len() == 1;
    match deps.stats.get(champion_id, role, bracket).await {
        // Without a role there is no lane opponent to speak of.
        // Nor in the usual lane shown instead of a rare one.
        Ok(Some(s)) if role == Some(s.role) && !enemies.is_empty() => deps
            .stats
            .against(s, enemies, chosen, bracket)
            .await
            .map(Json)
            .map_err(IntoResponse::into_response),
        Ok(Some(s)) => Ok(Json(s)),
        Ok(None) => {
            Err((StatusCode::NOT_FOUND, Json(json!({ "error": "no_data" }))).into_response())
        }
        Err(e) => Err(e.into_response()),
    }
}

async fn meta(State(deps): State<AppDeps>) -> Result<Json<MetaResponse>, ApiError> {
    let current = match deps.ddragon.current_patch().await {
        Ok(p) if !p.is_empty() => Some(p),
        _ => None,
    };
    let status = *deps
        .crawler_status
        .read()
        .unwrap_or_else(|e| e.into_inner());
    let region = deps.cfg.platform.clone();
    let counters = CrawlSnapshot::take(&deps, status);
    let repo = deps.repo.clone();
    // SQLite is synchronous: run the queries off the async workers.
    tokio::task::spawn_blocking(move || {
        let patch = match current {
            Some(p) => p,
            None => repo.patches()?.into_iter().next().unwrap_or_default(),
        };
        let by_tier = repo.match_counts_by_tier(&patch)?;
        let bracket_matches = BRACKETS
            .iter()
            .map(|b| {
                let n = by_tier
                    .iter()
                    .enumerate()
                    .filter(|(rank, _)| {
                        u8::try_from(*rank)
                            .ok()
                            .and_then(Tier::from_rank)
                            .is_some_and(|t| b.contains(t))
                    })
                    .map(|(_, n)| n)
                    .sum();
                (*b, n)
            })
            .collect();
        Ok(Json(MetaResponse {
            total_matches: repo.match_count(&patch, Bracket::All)?,
            bracket_matches,
            patch,
            region,
            crawler: counters.info(&repo)?,
        }))
    })
    .await?
}

/// What the crawler and the limiter report, read on the async side so the
/// blocking part only needs the database. Shared with `/v1/home`.
pub(super) struct CrawlSnapshot {
    status: CrawlerStatus,
    usage: crate::riot::rate_limiter::Usage,
    players_crawled: u64,
    matches_stored: u64,
    matches_skipped: u64,
    alerts: Vec<ServerAlert>,
    /// Keyless caller: the health of the crawler only, none of its counters.
    guest: bool,
}

impl CrawlSnapshot {
    pub(super) fn take(deps: &AppDeps, status: CrawlerStatus) -> Self {
        let (players_crawled, matches_stored, matches_skipped) = deps.crawl_counters.snapshot();
        Self {
            status,
            usage: deps.limiter.usage_last_hour(),
            players_crawled,
            matches_stored,
            matches_skipped,
            guest: crate::guest::current().is_some(),
            alerts: deps
                .health
                .alerts(
                    deps.cfg.crawler_enabled,
                    deps.limiter.key_refused_since(),
                    crate::ops::now_secs(),
                )
                .into_iter()
                .map(|(kind, _)| kind)
                .collect(),
        }
    }

    pub(super) fn info(&self, repo: &Repo) -> Result<CrawlerInfo, crate::db::DbError> {
        if self.guest {
            return Ok(CrawlerInfo {
                status: self.status,
                last_match_at: None,
                matches_stored_24h: 0,
                calls_last_hour: CallsPerUsage::default(),
                pending_players: Vec::new(),
                players_crawled: 0,
                matches_stored: 0,
                matches_skipped: 0,
                // Health, like the status: no figures in it.
                alerts: self.alerts.clone(),
            });
        }
        Ok(CrawlerInfo {
            status: self.status,
            last_match_at: repo.last_match_at()?.map(rfc3339_from_millis),
            matches_stored_24h: repo.matches_stored_since(now_ms() - DAY_MS)?,
            calls_last_hour: CallsPerUsage {
                crawler: self.usage.background,
                players: self.usage.interactive,
            },
            pending_players: repo
                .pending_players_by_tier()?
                .into_iter()
                .map(|(tier, count)| PendingPlayers { tier, count })
                .collect(),
            players_crawled: self.players_crawled,
            matches_stored: self.matches_stored,
            matches_skipped: self.matches_skipped,
            alerts: self.alerts.clone(),
        })
    }
}

const DAY_MS: i64 = 24 * 3600 * 1000;

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_epoch_millis() {
        assert_eq!(rfc3339_from_millis(0), "1970-01-01T00:00:00Z");
        assert_eq!(
            rfc3339_from_millis(1_700_000_000_000),
            "2023-11-14T22:13:20Z"
        );
    }

    #[test]
    fn previous_patch_is_newest_older() {
        let known: Vec<String> = ["26.10", "26.9", "26.2", "25.24"].map(String::from).into();
        assert_eq!(previous_patch("26.10", &known).as_deref(), Some("26.9"));
        assert_eq!(previous_patch("25.24", &known), None);
    }

    #[test]
    fn cache_keeps_only_current_and_previous_patches() {
        let cache: Mutex<HashMap<CacheKey, (Instant, ())>> = Mutex::new(HashMap::new());
        let bracket = TierRange::from(Bracket::Diamond);
        for patch in ["26.8", "26.9", "26.10"] {
            cache
                .lock()
                .unwrap()
                .insert((patch.into(), 1, Role::Mid, bracket), (Instant::now(), ()));
        }
        purge_cache(&cache, "26.10", Some("26.9"));
        let mut kept: Vec<_> = cache.lock().unwrap().keys().map(|k| k.0.clone()).collect();
        kept.sort();
        assert_eq!(kept, ["26.10", "26.9"]);
        purge_cache(&cache, "26.10", None);
        assert_eq!(cache.lock().unwrap().len(), 1);
    }

    #[test]
    fn purge_runs_only_when_the_current_patch_changes() {
        let cache: Mutex<HashMap<CacheKey, (Instant, ())>> = Mutex::new(HashMap::new());
        let seen = Mutex::new(String::new());
        let bracket = TierRange::from(Bracket::Diamond);
        let put = |patch: &str| {
            cache
                .lock()
                .unwrap()
                .insert((patch.into(), 1, Role::Mid, bracket), (Instant::now(), ()));
        };
        put("26.8");
        assert!(purge_if_patch_changed(&cache, &seen, "26.10", Some("26.9")));
        assert!(cache.lock().unwrap().is_empty());
        put("26.8");
        assert!(!purge_if_patch_changed(
            &cache,
            &seen,
            "26.10",
            Some("26.9")
        ));
        assert_eq!(cache.lock().unwrap().len(), 1);
        assert!(purge_if_patch_changed(
            &cache,
            &seen,
            "26.11",
            Some("26.10")
        ));
    }
}
