//! Meta endpoints computed over all the stored games: `GET /v1/tierlist`.

use std::collections::HashMap;
use std::sync::Arc;

use axum::extract::{Query, State};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use hpl_shared::{
    Bracket, ChampionRotation, DuoPair, DuoResponse, HomeResponse, PatchChanges, Role, Tier,
    TierListResponse, TierRange,
};

use super::stats::{CrawlSnapshot, HomeCached};
use super::{ApiError, AppDeps};
use crate::db::Repo;
use crate::tierlist::{compute, compute_with_off_meta};

/// Fewest games for a pair to show up as off-meta.
const OFF_META_MIN: u32 = 10;
/// Longest duo list returned.
const DUO_MAX: usize = 100;

pub fn routes() -> Router<AppDeps> {
    Router::new()
        .route("/tierlist", get(tierlist))
        .route("/duo", get(duo))
        .route("/home", get(home))
        .route("/patch-changes", get(patch_changes))
        .route("/rotation", get(rotation))
}

fn patch_key(p: &str) -> Option<(u32, u32)> {
    let (a, b) = p.split_once('.')?;
    Some((a.parse().ok()?, b.parse().ok()?))
}

/// Every patch with data (stored or archived), newest first.
pub(super) fn known_patches(repo: &Repo) -> Result<Vec<String>, ApiError> {
    let mut all = repo.patches()?;
    for p in repo.archived_patches()? {
        if !all.contains(&p) {
            all.push(p);
        }
    }
    all.sort_by_key(|p| std::cmp::Reverse(patch_key(p)));
    Ok(all)
}

/// Newest known patch older than `patch`.
pub(super) fn previous_of(patch: &str, known: &[String]) -> Option<String> {
    let cur = patch_key(patch)?;
    known
        .iter()
        .filter(|p| patch_key(p).is_some_and(|k| k < cur))
        .max_by_key(|p| patch_key(p))
        .cloned()
}

/// `tier=` (default DIAMOND, like `/v1/stats`) and `max=` (default unbounded).
pub(super) fn parse_range(q: &HashMap<String, String>) -> Result<TierRange, Response> {
    let bad = || ApiError::BadRequest.into_response();
    let min = match q.get("tier") {
        None => Bracket::Diamond,
        Some(t) => Bracket::parse(t).ok_or_else(bad)?,
    };
    let max = match q.get("max") {
        None => None,
        Some(t) => match Tier::from_riot(t) {
            Some(t) if t >= min.min_tier() => Some(t),
            _ => return Err(bad()),
        },
    };
    Ok(TierRange { min, max })
}

/// `GET /v1/duo?first=&second=&tier=&max=&patch=`: pairs of two allied roles.
async fn duo(
    State(deps): State<AppDeps>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<DuoResponse>, Response> {
    let bad = || ApiError::BadRequest.into_response();
    let role = |key: &str| {
        q.get(key)
            .and_then(|r| serde_json::from_value::<Role>(serde_json::Value::String(r.clone())).ok())
            .ok_or_else(bad)
    };
    let (first, second) = (role("first")?, role("second")?);
    if first == second {
        return Err(bad());
    }
    let range = parse_range(&q)?;
    let wanted = q.get("patch").cloned();
    let current = deps
        .ddragon
        .current_patch()
        .await
        .ok()
        .filter(|p| !p.is_empty());
    let key = format!("{current:?}|{wanted:?}|{first:?}|{second:?}|{range:?}");
    if let Some(hit) = deps.stats.champions.duos.get(&key) {
        return Ok(Json((*hit).clone()));
    }
    let repo = deps.repo.clone();
    let min_games = u64::from(deps.cfg.min_games);
    let out = tokio::task::spawn_blocking(move || {
        let known = known_patches(&repo)?;
        let patch = match wanted.or(current) {
            Some(p) if known.contains(&p) => p,
            _ => known.first().cloned().unwrap_or_default(),
        };
        // Win rate of each champion in its role, to measure what the pair adds.
        let alone = |role| -> Result<HashMap<u32, f64>, ApiError> {
            Ok(repo
                .patch_figures(&patch, range, Some(role))?
                .picks
                .iter()
                .filter(|c| c.games >= min_games.min(c.games.max(1)))
                .map(|c| (c.champion_id, c.wins as f64 / c.games.max(1) as f64))
                .collect())
        };
        let (a, b) = (alone(first)?, alone(second)?);
        let mut pairs: Vec<DuoPair> = repo
            .duo_counts(&patch, first, second, range)?
            .into_iter()
            .filter(|p| p.games >= crate::matchups::MIN_PAIR_GAMES)
            .filter_map(|p| {
                let win_rate = p.wins as f64 / p.games as f64;
                let base = (a.get(&p.first)? + b.get(&p.second)?) / 2.0;
                Some(DuoPair {
                    first: p.first,
                    second: p.second,
                    games: u32::try_from(p.games).unwrap_or(u32::MAX),
                    win_rate,
                    synergy: win_rate - base,
                })
            })
            .collect();
        pairs.sort_by(|x, y| {
            y.synergy
                .total_cmp(&x.synergy)
                .then(y.games.cmp(&x.games))
                .then((x.first, x.second).cmp(&(y.first, y.second)))
        });
        pairs.truncate(DUO_MAX);
        Ok::<_, ApiError>(DuoResponse {
            patch,
            bracket: range.min,
            bracket_max: range.max,
            first,
            second,
            pairs,
        })
    })
    .await
    .map_err(|e| ApiError::from(e).into_response())?
    .map_err(IntoResponse::into_response)?;
    let out = Arc::new(out);
    deps.stats.champions.duos.put(key, out.clone());
    Ok(Json((*out).clone()))
}

async fn tierlist(
    State(deps): State<AppDeps>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<TierListResponse>, Response> {
    let bad = || ApiError::BadRequest.into_response();
    let role = match q.get("role") {
        None => None,
        Some(r) => Some(
            serde_json::from_value::<Role>(serde_json::Value::String(r.clone()))
                .map_err(|_| bad())?,
        ),
    };
    let range = parse_range(&q)?;
    let wanted = q.get("patch").cloned();
    // The current patch is part of the key: a new patch never serves the
    // previous patch's answer (old entries just expire).
    let current = deps
        .ddragon
        .current_patch()
        .await
        .ok()
        .filter(|p| !p.is_empty());
    let off_meta = match q.get("offmeta").map(String::as_str) {
        None | Some("0") => false,
        Some("1") => true,
        Some(_) => return Err(bad()),
    };
    let key = format!("{current:?}|{wanted:?}|{role:?}|{range:?}|{off_meta}");
    if let Some(hit) = deps.stats.tierlists.get(&key) {
        return Ok(Json((*hit).clone()));
    }
    let repo = deps.repo.clone();
    let min_games = deps.cfg.min_games;
    let out = tokio::task::spawn_blocking(move || {
        let known = known_patches(&repo)?;
        let patch = match wanted {
            Some(p) if known.contains(&p) => p,
            Some(_) => return Ok(None),
            None => match current {
                Some(c) if known.contains(&c) => c,
                _ => match known.first() {
                    Some(p) => p.clone(),
                    None => String::new(),
                },
            },
        };
        let previous = previous_of(&patch, &known);
        let cur = repo.patch_figures(&patch, range, role)?;
        let prev = match &previous {
            Some(p) => Some(repo.patch_figures(p, range, role)?),
            None => None,
        };
        Ok::<_, ApiError>(Some(TierListResponse {
            entries: if off_meta {
                compute_with_off_meta(&cur, prev.as_ref(), min_games, OFF_META_MIN.min(min_games))
            } else {
                compute(&cur, prev.as_ref(), min_games)
            },
            matches: cur.matches,
            patch,
            previous_patch: previous,
            role,
            bracket: range.min,
            bracket_max: range.max,
        }))
    })
    .await
    .map_err(|e| ApiError::from(e).into_response())?
    .map_err(IntoResponse::into_response)?;
    let Some(resp) = out else {
        return Err(bad());
    };
    let resp = Arc::new(resp);
    deps.stats.tierlists.put(key, resp.clone());
    Ok(Json((*resp).clone()))
}

/// `GET /v1/patch-changes`: what changed between the current patch and the
/// previous one (Data Dragon base stats and items; cached by the client).
async fn patch_changes(State(deps): State<AppDeps>) -> Result<Json<PatchChanges>, Response> {
    let changes = deps
        .ddragon
        .patch_changes()
        .await
        .map_err(|_| ApiError::Unavailable.into_response())?;
    Ok(Json((*changes).clone()))
}

/// `GET /v1/rotation`: the free champion rotation (one Riot call a day at
/// most, cached by the service).
async fn rotation(State(deps): State<AppDeps>) -> Result<Json<ChampionRotation>, Response> {
    match deps.rotation.rotation().await {
        Ok(r) => Ok(Json(r)),
        Err(e) => {
            tracing::warn!("rotation gratuite : {}", crate::error_chain(&e));
            Err(ApiError::Unavailable.into_response())
        }
    }
}

/// `GET /v1/home?tier=&max=`: everything the home screen needs, in one call.
async fn home(
    State(deps): State<AppDeps>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<HomeResponse>, Response> {
    let range = parse_range(&q)?;
    // Resolved first: the key holds the current patch, so a new patch never
    // serves the previous patch's answer.
    let current = deps
        .ddragon
        .current_patch()
        .await
        .ok()
        .filter(|p| !p.is_empty());
    let key = format!("{current:?}|{range:?}");
    let status = *deps
        .crawler_status
        .read()
        .unwrap_or_else(|e| e.into_inner());
    let snapshot = CrawlSnapshot::take(&deps, status);
    let cached = deps.stats.homes.get(&key);
    let repo = deps.repo.clone();
    let min_games = deps.cfg.min_games;
    let was_cached = cached.is_some();
    let (data, crawler) = tokio::task::spawn_blocking(move || {
        let data = match cached {
            Some(c) => c,
            None => {
                let known = known_patches(&repo)?;
                let patch = match current {
                    Some(c) if known.contains(&c) => c,
                    _ => known.first().cloned().unwrap_or_default(),
                };
                let previous = previous_of(&patch, &known);
                let cur = repo.patch_figures(&patch, range, None)?;
                let prev = match &previous {
                    Some(p) => Some(repo.patch_figures(p, range, None)?),
                    None => None,
                };
                Arc::new(HomeCached {
                    meta: crate::home::build(&cur, prev.as_ref(), min_games),
                    matches: cur.matches,
                    total_matches: repo.match_count(&patch, Bracket::All)?,
                    patch,
                    previous_patch: previous,
                })
            }
        };
        let crawler = snapshot.info(&repo)?;
        Ok::<_, ApiError>((data, crawler))
    })
    .await
    .map_err(|e| ApiError::from(e).into_response())?
    .map_err(IntoResponse::into_response)?;
    // Only a recomputed answer is stored: a hit must not renew its entry.
    if !was_cached {
        deps.stats.homes.put(key, data.clone());
    }
    Ok(Json(HomeResponse {
        patch: data.patch.clone(),
        previous_patch: data.previous_patch.clone(),
        bracket: range.min,
        bracket_max: range.max,
        matches: data.matches,
        total_matches: data.total_matches,
        crawler,
        top_by_role: data.meta.top_by_role.clone(),
        rising: data.meta.rising.clone(),
        falling: data.meta.falling.clone(),
        most_banned: data.meta.most_banned.clone(),
    }))
}
