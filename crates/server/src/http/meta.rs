//! Meta endpoints computed over all the stored games: `GET /v1/tierlist`.

use std::collections::HashMap;

use axum::extract::{Query, State};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use hpl_shared::{
    BanSuggestions, Bracket, ChampionRotation, DamageMixes, DuoPair, DuoResponse, HomeResponse,
    PatchChanges, Role, Tier, TierListResponse, TierRange,
};

use super::stats::{CrawlSnapshot, HomeCached};
use super::{ApiError, AppDeps};
use crate::db::{PatchFigures, Repo};
use crate::player::service::now_ms;
use crate::tierlist::{ban_suggestions, compute, compute_with_off_meta, promote_s_plus};

/// Fewest games for a pair to show up as off-meta.
const OFF_META_MIN: u32 = 10;
/// Most pairs one `only=` may ask.
const ONLY_MAX: usize = 5;
/// Longest duo list returned.
const DUO_MAX: usize = 100;

pub fn routes() -> Router<AppDeps> {
    Router::new()
        .route("/tierlist", get(tierlist))
        .route("/duo", get(duo))
        .route("/bans", get(bans))
        .route("/damage-mix", get(damage_mix))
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

/// `current` when stored, else the newest stored patch.
fn latest_of(current: Option<String>, known: &[String]) -> String {
    match current {
        Some(c) if known.contains(&c) => c,
        _ => known.first().cloned().unwrap_or_default(),
    }
}

/// A new patch is thin while it gives fewer than half the entries of the one
/// before.
fn is_thin(now: usize, before: usize) -> bool {
    now * 2 < before
}

/// The figures of a patch and of the one before it: what an answer describes.
struct Served {
    patch: String,
    cur: PatchFigures,
    previous: Option<String>,
    prev: Option<PatchFigures>,
}

fn figures_at(
    repo: &Repo,
    patch: String,
    known: &[String],
    range: TierRange,
) -> Result<Served, ApiError> {
    let previous = previous_of(&patch, known);
    let cur = repo.patch_figures(&patch, range, None)?;
    let prev = match &previous {
        Some(p) => Some(repo.patch_figures(p, range, None)?),
        None => None,
    };
    Ok(Served {
        patch,
        cur,
        previous,
        prev,
    })
}

/// When no patch is asked: the latest one, or the one before while it is thin.
/// Counted on the whole ranked list, so that every role, the tier list and the
/// home screen answer from the same patch.
fn latest_figures(
    repo: &Repo,
    current: Option<String>,
    known: &[String],
    range: TierRange,
    min_games: u32,
) -> Result<Served, ApiError> {
    let served = figures_at(repo, latest_of(current, known), known, range)?;
    let entries = |f: &PatchFigures| compute(f, None, min_games).len();
    match (&served.previous, &served.prev) {
        (Some(patch), Some(prev)) if is_thin(entries(&served.cur), entries(prev)) => {
            figures_at(repo, patch.clone(), known, range)
        }
        _ => Ok(served),
    }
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
    // A patch without data is as none asked: it has no place in the cache key.
    let wanted = match q.get("patch").cloned() {
        None => None,
        Some(p) => {
            let repo = deps.repo.clone();
            tokio::task::spawn_blocking(move || known_patches(&repo))
                .await
                .map_err(|e| ApiError::Task(e).into_response())?
                .map_err(IntoResponse::into_response)?
                .contains(&p)
                .then_some(p)
        }
    };
    // `only=103-64,…`: these pairs, wherever they stand in the list.
    let only = match q.get("only") {
        None => Vec::new(),
        Some(list) => list
            .split(',')
            .map(|pair| {
                let (a, b) = pair.split_once('-')?;
                let id = |s: &str| s.parse::<u32>().ok().filter(|&id| id != 0);
                Some((id(a)?, id(b)?))
            })
            .collect::<Option<Vec<_>>>()
            .filter(|pairs| pairs.len() <= ONLY_MAX)
            .ok_or_else(bad)?,
    };
    let current = deps
        .ddragon
        .current_patch()
        .await
        .ok()
        .filter(|p| !p.is_empty());
    let key = format!("{current:?}|{wanted:?}|{first:?}|{second:?}|{range:?}");
    let repo = deps.repo.clone();
    let min_games = u64::from(deps.cfg.min_games);
    let compute = move || {
        let known = known_patches(&repo)?;
        // Every pair of a patch, the best first.
        let pairs_of = |patch: &str| -> Result<Vec<DuoPair>, ApiError> {
            // Win rate of each champion in its role, to measure what the pair adds.
            let alone = |role| -> Result<HashMap<u32, f64>, ApiError> {
                Ok(repo
                    .patch_figures(patch, range, Some(role))?
                    .picks
                    .iter()
                    .filter(|c| c.games >= min_games.min(c.games.max(1)))
                    .map(|c| (c.champion_id, c.wins as f64 / c.games.max(1) as f64))
                    .collect())
            };
            let (a, b) = (alone(first)?, alone(second)?);
            let mut pairs: Vec<DuoPair> = repo
                .duo_counts(patch, first, second, range)?
                .into_iter()
                .filter(|p| p.games >= crate::matchups::MIN_PAIR_GAMES)
                .filter_map(|p| {
                    let win_rate = p.wins as f64 / p.games as f64;
                    let base = pair_base(*a.get(&p.first)?, *b.get(&p.second)?);
                    Some(DuoPair {
                        first: p.first,
                        second: p.second,
                        games: u32::try_from(p.games).unwrap_or(u32::MAX),
                        win_rate,
                        synergy: win_rate - base,
                    })
                })
                .collect();
            sort_duos(&mut pairs);
            Ok(pairs)
        };
        let asked = wanted.filter(|p| known.contains(p));
        let pinned = asked.is_some();
        let mut patch = asked.unwrap_or_else(|| latest_of(current, &known));
        let mut pairs = pairs_of(&patch)?;
        if let Some(previous) = previous_of(&patch, &known).filter(|_| !pinned) {
            let older = pairs_of(&previous)?;
            if is_thin(pairs.len(), older.len()) {
                (patch, pairs) = (previous, older);
            }
        }
        Ok::<_, ApiError>(Some(DuoResponse {
            patch,
            bracket: range.min,
            bracket_max: range.max,
            first,
            second,
            pairs,
        }))
    };
    let out = deps
        .stats
        .champions
        .duos
        .get_or_compute(key, compute)
        .await
        .map_err(IntoResponse::into_response)?;
    let all = out.ok_or_else(bad)?;
    // Taken out of the cached answer, which serves every `only`.
    let asked = |p: &&DuoPair| only.is_empty() || only.contains(&(p.first, p.second));
    Ok(Json(DuoResponse {
        patch: all.patch.clone(),
        pairs: all
            .pairs
            .iter()
            .filter(asked)
            .take(DUO_MAX)
            .cloned()
            .collect(),
        bracket: all.bracket,
        bracket_max: all.bracket_max,
        first,
        second,
    }))
}

/// Games at which a pair's measured synergy weighs half in the ranking: the
/// sampling variance of one game (0.25) over the variance of real synergies.
/// On 89 000 stored games (December 2026) the spread seen between pairs of 50
/// games or more is almost all noise, which puts it at 1 000 or more.
const DUO_PRIOR_GAMES: f64 = 1000.0;

/// Win rate to expect from a pair that adds nothing: the edges of both
/// champions over 50 % add up (slope measured on the stored pairs: 1.00).
fn pair_base(first: f64, second: f64) -> f64 {
    first + second - 0.5
}

/// Best first, the synergy drawn towards 0 by `n / (n + k)` for the order only.
fn sort_duos(pairs: &mut [DuoPair]) {
    let weighted = |p: &DuoPair| {
        let games = f64::from(p.games);
        p.synergy * games / (games + DUO_PRIOR_GAMES)
    };
    pairs.sort_by(|x, y| {
        weighted(y)
            .total_cmp(&weighted(x))
            .then(y.games.cmp(&x.games))
            .then((x.first, x.second).cmp(&(y.first, y.second)))
    });
}

/// Under this many games a win rate says nothing, whatever `MIN_GAMES` is.
const BAN_MIN_GAMES: u32 = 50;
const ALL_ROLES: [Role; 5] = [Role::Top, Role::Jungle, Role::Mid, Role::Adc, Role::Support];

/// `roles=mid,top` (distinct, in order); all five when absent.
fn parse_roles(q: &HashMap<String, String>) -> Result<Vec<Role>, ()> {
    let Some(raw) = q.get("roles") else {
        return Ok(ALL_ROLES.to_vec());
    };
    let mut roles = Vec::new();
    for part in raw.split(',') {
        let role = serde_json::from_value::<Role>(serde_json::Value::String(part.to_string()))
            .map_err(|_| ())?;
        if !roles.contains(&role) {
            roles.push(role);
        }
    }
    Ok(roles)
}

/// `GET /v1/bans?roles=&tier=&max=`: the current patch, or the one before while
/// the new one cannot give two choices.
/// Kept for apps up to 1.1; newer ones no longer ask.
async fn bans(
    State(deps): State<AppDeps>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<BanSuggestions>, Response> {
    let bad = || ApiError::BadRequest.into_response();
    let roles = parse_roles(&q).map_err(|()| bad())?;
    let range = parse_range(&q)?;
    let current = deps
        .ddragon
        .current_patch()
        .await
        .ok()
        .filter(|p| !p.is_empty());
    let key = format!("{current:?}|{roles:?}|{range:?}");
    let repo = deps.repo.clone();
    let min_games = deps.cfg.min_games.max(BAN_MIN_GAMES);
    let compute = move || {
        let known = known_patches(&repo)?;
        let patch = match current {
            Some(p) if known.contains(&p) => p,
            _ => known.first().cloned().unwrap_or_default(),
        };
        let at = |patch: String| -> Result<BanSuggestions, ApiError> {
            let figures = repo.patch_figures(&patch, range, None)?;
            Ok(BanSuggestions {
                entries: ban_suggestions(&figures, &roles, min_games),
                patch,
                roles: roles.clone(),
                min_games,
            })
        };
        let previous = previous_of(&patch, &known);
        let mut out = at(patch)?;
        if let Some(previous) = previous.filter(|_| out.entries.is_empty()) {
            let older = at(previous)?;
            if !older.entries.is_empty() {
                out = older;
            }
        }
        Ok::<_, ApiError>(Some(out))
    };
    let out = deps
        .stats
        .champions
        .bans
        .get_or_compute(key, compute)
        .await
        .map_err(IntoResponse::into_response)?;
    let out = out.ok_or_else(bad)?;
    Ok(Json((*out).clone()))
}

/// `GET /v1/damage-mix`: average damage by type of each champion (stored games
/// only, no Riot call). Empty until enough games are in; unknown to apps up to 1.5.
async fn damage_mix(State(deps): State<AppDeps>) -> Result<Json<DamageMixes>, Response> {
    let repo = deps.repo.clone();
    let out = deps
        .stats
        .champions
        .damage
        .get_or_compute(String::new(), move || {
            Ok::<_, ApiError>(Some(DamageMixes {
                champions: repo.damage_mixes()?,
            }))
        })
        .await
        .map_err(IntoResponse::into_response)?
        .ok_or_else(|| ApiError::Unavailable.into_response())?;
    Ok(Json((*out).clone()))
}

/// `days=7|14|30`, exclusive with `patch`.
fn parse_days(q: &HashMap<String, String>) -> Result<Option<u32>, ()> {
    let days = match q.get("days").map(String::as_str) {
        None => return Ok(None),
        Some("7") => 7,
        Some("14") => 14,
        Some("30") => 30,
        Some(_) => return Err(()),
    };
    if q.contains_key("patch") {
        return Err(());
    }
    Ok(Some(days))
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
    let days = parse_days(&q).map_err(|()| bad())?;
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
    let s_plus = match q.get("splus").map(String::as_str) {
        None | Some("0") => false,
        Some("1") => true,
        Some(_) => return Err(bad()),
    };
    let key = format!("{current:?}|{wanted:?}|{days:?}|{role:?}|{range:?}|{off_meta}|{s_plus}");
    let repo = deps.repo.clone();
    let min_games = deps.cfg.min_games;
    let compute = move || {
        let entries = |cur: &PatchFigures, prev: Option<&PatchFigures>| {
            let mut out = if off_meta {
                compute_with_off_meta(cur, prev, min_games, OFF_META_MIN.min(min_games))
            } else {
                compute(cur, prev, min_games)
            };
            if s_plus {
                promote_s_plus(&mut out);
            }
            // Filtered here: the lane shares need every lane.
            out.retain(|e| role.is_none_or(|r| e.role == r));
            out
        };
        if let Some(days) = days {
            let since = now_ms() - i64::from(days) * 86_400_000;
            let (figures, first) = repo.period_figures(since, range, None)?;
            // No delta: there is no previous period to compare with.
            return Ok::<_, ApiError>(Some(TierListResponse {
                entries: entries(&figures, None),
                matches: figures.matches,
                patch: String::new(),
                previous_patch: None,
                latest_patch: None,
                role,
                bracket: range.min,
                bracket_max: range.max,
                days: Some(days),
                since_ms: first,
            }));
        }
        let known = known_patches(&repo)?;
        let latest = Some(latest_of(current.clone(), &known)).filter(|p| !p.is_empty());
        let Served {
            patch,
            cur,
            previous,
            prev,
        } = match wanted {
            Some(p) if known.contains(&p) => figures_at(&repo, p, &known, range)?,
            Some(_) => return Ok(None),
            None => latest_figures(&repo, current, &known, range, min_games)?,
        };
        Ok::<_, ApiError>(Some(TierListResponse {
            entries: entries(&cur, prev.as_ref()),
            matches: cur.matches,
            patch,
            previous_patch: previous,
            latest_patch: latest,
            role,
            bracket: range.min,
            bracket_max: range.max,
            days: None,
            since_ms: None,
        }))
    };
    let out = deps
        .stats
        .tierlists
        .get_or_compute(key, compute)
        .await
        .map_err(IntoResponse::into_response)?;
    let resp = out.ok_or_else(bad)?;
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
            // Warned by the service, once per attempt: not at every request.
            tracing::debug!("rotation indisponible : {e}");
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
    let repo = deps.repo.clone();
    let min_games = deps.cfg.min_games;
    let compute = move || {
        let known = known_patches(&repo)?;
        let Served {
            patch,
            cur,
            previous,
            prev,
        } = latest_figures(&repo, current, &known, range, min_games)?;
        Ok::<_, ApiError>(Some(HomeCached {
            meta: crate::home::build(&cur, prev.as_ref(), min_games),
            matches: cur.matches,
            total_matches: repo.match_count(&patch, Bracket::All)?,
            patch,
            previous_patch: previous,
        }))
    };
    let data = deps
        .stats
        .homes
        .get_or_compute(key, compute)
        .await
        .map_err(IntoResponse::into_response)?
        .ok_or_else(|| ApiError::Unavailable.into_response())?;
    let repo = deps.repo.clone();
    let crawler = tokio::task::spawn_blocking(move || snapshot.info(&repo))
        .await
        .map_err(|e| ApiError::from(e).into_response())?
        .map_err(|e| ApiError::from(e).into_response())?;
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

#[cfg(test)]
mod period_tests {
    use super::*;

    fn query(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    #[test]
    fn duos_are_ordered_by_synergy_weighted_by_their_games() {
        let pair = |first, games, synergy| DuoPair {
            first,
            second: 1,
            games,
            win_rate: 0.5,
            synergy,
        };
        let mut pairs = vec![
            pair(1, 50, 0.08),
            pair(2, 3000, 0.03),
            pair(3, 3000, -0.03),
            pair(4, 50, -0.08),
        ];
        sort_duos(&mut pairs);
        let ids: Vec<u32> = pairs.iter().map(|p| p.first).collect();
        assert_eq!(ids, [2, 1, 4, 3]);
        // Le tri seul est pondéré : la synergie servie reste la mesure.
        assert!((pairs[1].synergy - 0.08).abs() < 1e-12);
    }

    #[test]
    fn days_is_7_14_or_30_and_excludes_a_patch() {
        assert_eq!(parse_days(&query(&[])), Ok(None));
        for d in [7, 14, 30] {
            assert_eq!(parse_days(&query(&[("days", &d.to_string())])), Ok(Some(d)));
        }
        for bad in ["0", "1", "31", "07", "-7", "", "x"] {
            assert_eq!(parse_days(&query(&[("days", bad)])), Err(()), "{bad}");
        }
        assert_eq!(
            parse_days(&query(&[("days", "7"), ("patch", "26.9")])),
            Err(())
        );
    }
}

#[cfg(test)]
mod tests {
    use super::pair_base;

    #[test]
    fn a_pair_is_measured_against_both_edges_added() {
        // 65 % together, 56.5 % and 51.5 % apart: +7 points, not +11.
        assert!((0.65 - pair_base(0.565, 0.515) - 0.07).abs() < 1e-9);
        assert!((pair_base(0.5, 0.5) - 0.5).abs() < 1e-9);
    }
}
