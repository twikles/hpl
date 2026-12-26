//! Champion pages computed over the stored games (no Riot call):
//! `GET /v1/champion/{id}/patches?role=&tier=&max=` (also `/matchups` and
//! `/averages`).

use std::collections::HashMap;

use axum::extract::{Path, Query, State};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use hpl_shared::{
    BanSuggestions, Bracket, ChampionDetails, ChampionPlayers, ChampionSouls, ChampionSynergies,
    ChampionTrend, CountersResponse, DamageMixes, DayPoint, DuoResponse, MatchupsResponse,
    RankAverages, Role, SoulGames, SoulRecord, Synergy, TierRange,
};

use super::meta::{known_patches, parse_range, previous_of};
use super::{ApiError, AppDeps};
use crate::averages::{self, Scope};
use crate::db::SoulRow;
use crate::otp::{parse_limit, players};
use crate::tierlist::TtlCache;
use crate::trend::point;

/// Newest patches shown on a curve (the archive grows by one per patch).
pub const MAX_POINTS: usize = 30;

/// Answers cached 10 minutes (bounded: expired entries go on each store).
#[derive(Default)]
pub struct ChampionCaches {
    pub trends: TtlCache<ChampionTrend>,
    pub matchups: TtlCache<MatchupsResponse>,
    pub counters: TtlCache<CountersResponse>,
    pub averages: TtlCache<RankAverages>,
    pub details: TtlCache<ChampionDetails>,
    pub synergies: TtlCache<ChampionSynergies>,
    pub duos: TtlCache<DuoResponse>,
    pub bans: TtlCache<BanSuggestions>,
    pub damage: TtlCache<DamageMixes>,
    pub souls: TtlCache<ChampionSouls>,
    pub players: TtlCache<ChampionPlayers>,
}

pub fn routes() -> Router<AppDeps> {
    Router::new()
        .route("/champion/{id}/patches", get(patches))
        .route("/champion/{id}/matchups", get(matchups))
        .route("/champion/{id}/counters", get(counters))
        .route("/champion/{id}/averages", get(averages_of))
        .route("/champion/{id}/details", get(details_of))
        .route("/champion/{id}/synergies", get(synergies_of))
        .route("/champion/{id}/souls", get(souls_of))
        .route("/champion/{id}/players", get(players_of))
}

/// `GET /v1/champion/{id}/players?limit=`: the apex players of a champion, by
/// official rank (stored games only, no Riot call).
async fn players_of(
    State(deps): State<AppDeps>,
    Path(id): Path<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<ChampionPlayers>, Response> {
    let bad = || ApiError::BadRequest.into_response();
    let id = id.parse::<u32>().ok().filter(|&v| v != 0).ok_or_else(bad)?;
    let limit = parse_limit(q.get("limit").map(String::as_str)).ok_or_else(bad)?;
    let repo = deps.repo.clone();
    let out = deps
        .stats
        .champions
        .players
        .get_or_compute(format!("{id}|{limit}"), move || {
            Ok::<_, ApiError>(Some(players(&repo, Some(id), limit)?))
        })
        .await
        .map_err(IntoResponse::into_response)?
        .ok_or_else(|| ApiError::Unavailable.into_response())?;
    Ok(Json((*out).clone()))
}

fn parse_champion(id: &str) -> Result<u32, Response> {
    id.parse::<u32>()
        .ok()
        .filter(|n| *n > 0)
        .ok_or_else(|| ApiError::BadRequest.into_response())
}

pub(super) fn parse_role(q: &HashMap<String, String>) -> Result<Option<Role>, Response> {
    match q.get("role") {
        None => Ok(None),
        Some(r) => serde_json::from_value::<Role>(serde_json::Value::String(r.clone()))
            .map(Some)
            .map_err(|_| ApiError::BadRequest.into_response()),
    }
}

async fn patches(
    State(deps): State<AppDeps>,
    Path(id): Path<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<ChampionTrend>, Response> {
    let champion_id = parse_champion(&id)?;
    let role = parse_role(&q)?;
    let range = parse_range(&q)?;
    let key = format!("{champion_id}|{role:?}|{range:?}");
    let repo = deps.repo.clone();
    let min_games = deps.cfg.min_games;
    let compute = move || {
        let mut known = known_patches(&repo)?;
        // `known_patches` is newest first: keep the newest, show oldest first.
        known.truncate(MAX_POINTS);
        known.reverse();
        let mut points = Vec::new();
        for patch in &known {
            let figures = repo.patch_figures(patch, range, role)?;
            if let Some(p) = point(patch, champion_id, role, &figures, min_games) {
                points.push(p);
            }
        }
        // No point on any patch: the champion is unknown to the stored games.
        Ok::<_, ApiError>((!points.is_empty()).then_some(ChampionTrend {
            champion_id,
            role,
            bracket: range.min,
            bracket_max: range.max,
            points,
        }))
    };
    let out = deps
        .stats
        .champions
        .trends
        .get_or_compute(key, compute)
        .await
        .map_err(IntoResponse::into_response)?;
    let resp = out.ok_or_else(no_data)?;
    Ok(Json((*resp).clone()))
}

/// `GET /v1/champion/{id}/matchups?role=&tier=&max=`: lane duels (role
/// defaults to the champion's most played one). Same pool rule as the stats:
/// when the current patch has fewer than `MIN_GAMES` games of the champion in
/// that role and the previous one has more, the previous patch is used.
///
/// `widen=1` widens each duel short of games as [`counters`] does (chosen
/// ranks, every rank, two patches) and names the step; the patch is then the
/// current one. Only on demand: an older app would show those figures under
/// the name of its rank range.
async fn matchups(
    State(deps): State<AppDeps>,
    Path(id): Path<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<MatchupsResponse>, Response> {
    let champion_id = parse_champion(&id)?;
    let role = parse_role(&q)?;
    let range = parse_range(&q)?;
    let widen = match q.get("widen").map(String::as_str) {
        None | Some("0") => false,
        Some("1") => true,
        Some(_) => return Err(ApiError::BadRequest.into_response()),
    };
    let current = deps
        .ddragon
        .current_patch()
        .await
        .ok()
        .filter(|p| !p.is_empty());
    let key = format!("{current:?}|{champion_id}|{role:?}|{range:?}|{widen}");
    let repo = deps.repo.clone();
    let min_games = u64::from(deps.cfg.min_games);
    let compute = move || {
        let known = known_patches(&repo)?;
        let patch = match current {
            Some(c) if known.contains(&c) => c,
            _ => match known.first() {
                Some(p) => p.clone(),
                None => return Ok(None),
            },
        };
        let previous = previous_of(&patch, &known);
        let role = match role {
            Some(r) => r,
            None => match repo.most_played_role(&patch, champion_id, range)? {
                Some(r) => r,
                None => match previous
                    .as_deref()
                    .map(|p| repo.most_played_role(p, champion_id, range))
                    .transpose()?
                    .flatten()
                {
                    Some(r) => r,
                    // Widened duels may exist outside the chosen ranks only.
                    None if widen => {
                        match repo.most_played_role(&patch, champion_id, Bracket::All)? {
                            Some(r) => r,
                            None => return Ok(None),
                        }
                    }
                    None => return Ok(None),
                },
            },
        };
        if widen {
            let counts =
                repo.counter_counts(&patch, previous.as_deref(), champion_id, role, range)?;
            let games: u64 = counts.iter().map(|c| c.tier.0).sum();
            if counts.is_empty() {
                return Ok(None);
            }
            let tier_is_all = range.min == Bracket::All && range.max.is_none();
            let (matchups, best, worst) = crate::matchups::build_widened(&counts, tier_is_all);
            return Ok(Some(MatchupsResponse {
                champion_id,
                role,
                patch,
                from_previous_patch: false,
                bracket: range.min,
                bracket_max: range.max,
                games: u32::try_from(games).unwrap_or(u32::MAX),
                matchups,
                best,
                worst,
            }));
        }
        let total = |duels: &[crate::db::DuelCount]| duels.iter().map(|d| d.games).sum::<u64>();
        let mut duels = repo.duel_counts(&patch, champion_id, role, range)?;
        let (mut used, mut from_previous) = (patch, false);
        if total(&duels) < min_games {
            if let Some(prev) = previous {
                let before = repo.duel_counts(&prev, champion_id, role, range)?;
                if total(&before) > total(&duels) {
                    duels = before;
                    used = prev;
                    from_previous = true;
                }
            }
        }
        let games = total(&duels);
        if games == 0 {
            return Ok(None);
        }
        let (matchups, best, worst) = crate::matchups::build(&duels);
        Ok::<_, ApiError>(Some(MatchupsResponse {
            champion_id,
            role,
            patch: used,
            from_previous_patch: from_previous,
            bracket: range.min,
            bracket_max: range.max,
            games: u32::try_from(games).unwrap_or(u32::MAX),
            matchups,
            best,
            worst,
        }))
    };
    let out = deps
        .stats
        .champions
        .matchups
        .get_or_compute(key, compute)
        .await
        .map_err(IntoResponse::into_response)?;
    let resp = out.ok_or_else(no_data)?;
    Ok(Json((*resp).clone()))
}

/// `GET /v1/champion/{id}/counters?role=&tier=&max=`: who beats this champion
/// in that lane, each duel at the first widening step with enough games. The
/// player's champions, bans and picks are not sent: the app filters.
async fn counters(
    State(deps): State<AppDeps>,
    Path(id): Path<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<CountersResponse>, Response> {
    let champion_id = parse_champion(&id)?;
    let role = parse_role(&q)?.ok_or_else(|| ApiError::BadRequest.into_response())?;
    let range = parse_range(&q)?;
    let current = deps
        .ddragon
        .current_patch()
        .await
        .ok()
        .filter(|p| !p.is_empty());
    let key = format!("{current:?}|{champion_id}|{role:?}|{range:?}");
    let repo = deps.repo.clone();
    let compute = move || {
        let known = known_patches(&repo)?;
        let patch = match current {
            Some(c) if known.contains(&c) => c,
            _ => match known.first() {
                Some(p) => p.clone(),
                None => return Ok(None),
            },
        };
        let previous = previous_of(&patch, &known);
        let counts = repo.counter_counts(&patch, previous.as_deref(), champion_id, role, range)?;
        let tier_is_all = range.min == Bracket::All && range.max.is_none();
        Ok::<_, ApiError>(Some(CountersResponse {
            champion_id,
            role,
            bracket: range.min,
            bracket_max: range.max,
            patch,
            previous_patch: previous,
            duels: crate::matchups::counters(&counts, tier_is_all),
        }))
    };
    let out = deps
        .stats
        .champions
        .counters
        .get_or_compute(key, compute)
        .await
        .map_err(IntoResponse::into_response)?;
    let resp = out.ok_or_else(no_data)?;
    Ok(Json((*resp).clone()))
}

/// `GET /v1/champion/{id}/averages?role=&tier=&max=`: what the champion does
/// on average in a role and a rank range. Previous-patch rule as for
/// [`matchups`]; the default role and the fallback only see counted games.
async fn averages_of(
    State(deps): State<AppDeps>,
    Path(id): Path<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<RankAverages>, Response> {
    let champion_id = parse_champion(&id)?;
    let role = parse_role(&q)?;
    let range = parse_range(&q)?;
    let current = deps
        .ddragon
        .current_patch()
        .await
        .ok()
        .filter(|p| !p.is_empty());
    let key = format!("{current:?}|{champion_id}|{role:?}|{range:?}");
    let repo = deps.repo.clone();
    let min_games = deps.cfg.min_games;
    let compute = move || {
        let known = known_patches(&repo)?;
        let patch = match &current {
            Some(c) if known.contains(c) => c.clone(),
            _ => match known.first() {
                Some(p) => p.clone(),
                None => return Ok(None),
            },
        };
        let previous = previous_of(&patch, &known);
        // Default role: chosen among the counted games only. The previous
        // patch decides when this one is under the minimum and has fewer.
        let role = match role {
            Some(r) => r,
            None => {
                let now = repo.average_role(&patch, champion_id, range)?;
                let before = match &previous {
                    Some(p) if now.is_none_or(|(_, n)| n < u64::from(min_games)) => {
                        repo.average_role(p, champion_id, range)?
                    }
                    _ => None,
                };
                match (now, before) {
                    (Some(n), Some(b)) if b.1 > n.1 => b.0,
                    (n, b) => match n.or(b) {
                        Some((r, _)) => r,
                        None => return Ok(None),
                    },
                }
            }
        };
        let mut sums = repo.average_sums(&patch, champion_id, role, range)?;
        let (mut used, mut fell_back) = (patch, false);
        if sums.games < u64::from(min_games) {
            if let Some(prev) = previous {
                let before = repo.average_sums(&prev, champion_id, role, range)?;
                if before.games > sums.games {
                    sums = before;
                    used = prev;
                    fell_back = true;
                }
            }
        }
        // Also true when nothing at all is stored for the current patch yet.
        let from_previous_patch = fell_back
            || current
                .as_deref()
                .is_some_and(|c| previous_of(c, std::slice::from_ref(&used)).is_some());
        let scope = Scope {
            champion_id,
            role,
            patch: used,
            from_previous_patch,
            range,
        };
        Ok::<_, ApiError>(averages::build(&sums, scope, min_games))
    };
    let out = deps
        .stats
        .champions
        .averages
        .get_or_compute(key, compute)
        .await
        .map_err(IntoResponse::into_response)?;
    let resp = out.ok_or_else(no_data)?;
    Ok(Json((*resp).clone()))
}

/// Days shown on the daily curves.
const DAYS: u32 = 30;

/// The patch and role a champion page reads: the current patch, or the previous
/// one when this one has too few games of the champion (rule of [`matchups`]).
struct Pool {
    patch: String,
    role: Role,
    from_previous_patch: bool,
    rows: Vec<crate::types::BuildRow>,
}

fn pool(
    repo: &crate::db::Repo,
    current: Option<String>,
    champion_id: u32,
    role: Option<Role>,
    range: TierRange,
    min_games: u32,
) -> Result<Option<Pool>, ApiError> {
    let known = known_patches(repo)?;
    let patch = match current {
        Some(c) if known.contains(&c) => c,
        _ => match known.first() {
            Some(p) => p.clone(),
            None => return Ok(None),
        },
    };
    let previous = previous_of(&patch, &known);
    let role = match role {
        Some(r) => r,
        None => {
            let found = match repo.most_played_role(&patch, champion_id, range)? {
                Some(r) => Some(r),
                None => previous
                    .as_deref()
                    .map(|p| repo.most_played_role(p, champion_id, range))
                    .transpose()?
                    .flatten(),
            };
            match found {
                Some(r) => r,
                None => return Ok(None),
            }
        }
    };
    let mut rows = repo.builds_for(&patch, champion_id, Some(role), range)?;
    let (mut used, mut from_previous) = (patch, false);
    if rows.len() < min_games as usize {
        if let Some(prev) = previous {
            let before = repo.builds_for(&prev, champion_id, Some(role), range)?;
            if before.len() > rows.len() {
                rows = before;
                used = prev;
                from_previous = true;
            }
        }
    }
    Ok((!rows.is_empty()).then_some(Pool {
        patch: used,
        role,
        from_previous_patch: from_previous,
        rows,
    }))
}

/// Totals of the known games; a side under `min_games` is not given, an
/// element with neither side is left out.
fn soul_records(rows: &[SoulRow], min_games: u32) -> (u32, u32, Option<i64>, Vec<SoulRecord>) {
    let (mut games, mut no_soul) = (0, 0);
    let mut souls: Vec<SoulRecord> = Vec::new();
    // Rows come sorted by element.
    for row in rows {
        games += row.games;
        if row.element.is_empty() {
            no_soul += row.games;
            continue;
        }
        if row.games < min_games {
            continue;
        }
        if souls.last().is_none_or(|s| s.element != row.element) {
            souls.push(SoulRecord {
                element: row.element.clone(),
                taken: None,
                conceded: None,
            });
        }
        let side = Some(SoulGames {
            games: row.games,
            wins: row.wins,
        });
        if let Some(soul) = souls.last_mut() {
            if row.taken {
                soul.taken = side;
            } else {
                soul.conceded = side;
            }
        }
    }
    let since = rows.iter().filter_map(|r| r.first_ms).min();
    (games, no_soul, since, souls)
}

/// `GET /v1/champion/{id}/souls?role=&tier=&max=`: same patch and role as the
/// other boards of the champion page.
async fn souls_of(
    State(deps): State<AppDeps>,
    Path(id): Path<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<ChampionSouls>, Response> {
    let min_games = deps.cfg.min_games;
    let max = parse_range(&q)?.max;
    champion_answer(
        deps,
        id,
        q,
        |c| &c.souls,
        move |repo, champion_id, pool, range| {
            let rows = repo.champion_souls(&pool.patch, champion_id, pool.role, range)?;
            let (games, no_soul, since_ms, souls) = soul_records(&rows, min_games);
            Ok(ChampionSouls {
                champion_id,
                role: pool.role,
                patch: pool.patch,
                from_previous_patch: pool.from_previous_patch,
                bracket: range.min,
                bracket_max: max,
                games,
                since_ms,
                no_soul,
                min_games,
                souls,
            })
        },
    )
    .await
}

fn no_data() -> Response {
    (
        axum::http::StatusCode::NOT_FOUND,
        Json(serde_json::json!({ "error": "no_data" })),
    )
        .into_response()
}

/// Shared shape of the two routes below: parse, cache, read off the async
/// workers, `404 no_data` when the champion has no stored game.
async fn champion_answer<T, F, C>(
    deps: AppDeps,
    id: String,
    q: HashMap<String, String>,
    cache: C,
    read: F,
) -> Result<Json<T>, Response>
where
    T: Clone + Send + Sync + 'static,
    C: Fn(&ChampionCaches) -> &TtlCache<T>,
    F: FnOnce(&crate::db::Repo, u32, Pool, TierRange) -> Result<T, ApiError> + Send + 'static,
{
    let champion_id = parse_champion(&id)?;
    let role = parse_role(&q)?;
    let range = parse_range(&q)?;
    let current = deps
        .ddragon
        .current_patch()
        .await
        .ok()
        .filter(|p| !p.is_empty());
    let key = format!("{current:?}|{champion_id}|{role:?}|{range:?}");
    let repo = deps.repo.clone();
    let min_games = deps.cfg.min_games;
    let compute = move || match pool(&repo, current, champion_id, role, range, min_games)? {
        Some(p) => read(&repo, champion_id, p, range).map(Some),
        None => Ok(None),
    };
    let out = cache(&deps.stats.champions)
        .get_or_compute(key, compute)
        .await
        .map_err(IntoResponse::into_response)?;
    let out = out.ok_or_else(no_data)?;
    Ok(Json((*out).clone()))
}

/// `GET /v1/champion/{id}/details?role=&tier=&max=`.
async fn details_of(
    State(deps): State<AppDeps>,
    Path(id): Path<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<ChampionDetails>, Response> {
    champion_answer(
        deps,
        id,
        q,
        |c| &c.details,
        |repo, champion_id, pool, range| {
            let daily = repo
                .day_counts(champion_id, pool.role, range, DAYS)?
                .into_iter()
                .map(|d| {
                    let per = |n: u64, of: u64| n as f64 / of.max(1) as f64;
                    DayPoint {
                        day: d.day * 86_400_000,
                        patch: d.patch,
                        games: u32::try_from(d.games).unwrap_or(u32::MAX),
                        win_rate: per(d.wins, d.games),
                        pick_rate: per(d.games, d.matches),
                        ban_rate: per(d.bans, d.matches),
                    }
                })
                .collect();
            let figures = repo.champion_figures(&pool.patch, champion_id, pool.role, range)?;
            Ok(ChampionDetails {
                figures: Some(figures),
                champion_id,
                role: Some(pool.role),
                patch: pool.patch,
                from_previous_patch: pool.from_previous_patch,
                bracket: range.min,
                bracket_max: range.max,
                daily,
                ..crate::details::tables(&pool.rows)
            })
        },
    )
    .await
}

/// `GET /v1/champion/{id}/synergies?role=&tier=&max=`: best allies.
async fn synergies_of(
    State(deps): State<AppDeps>,
    Path(id): Path<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<ChampionSynergies>, Response> {
    champion_answer(
        deps,
        id,
        q,
        |c| &c.synergies,
        |repo, champion_id, pool, range| {
            let mut partners: Vec<Synergy> = repo
                .ally_counts(&pool.patch, champion_id, pool.role, range)?
                .into_iter()
                .filter(|p| p.games >= crate::matchups::MIN_PAIR_GAMES)
                .map(|p| Synergy {
                    champion_id: p.second,
                    role: p.second_role,
                    games: u32::try_from(p.games).unwrap_or(u32::MAX),
                    win_rate: p.wins as f64 / p.games as f64,
                })
                .collect();
            partners.sort_by(|a, b| {
                b.win_rate
                    .total_cmp(&a.win_rate)
                    .then(b.games.cmp(&a.games))
                    .then(a.champion_id.cmp(&b.champion_id))
            });
            Ok(ChampionSynergies {
                champion_id,
                role: pool.role,
                patch: pool.patch,
                from_previous_patch: pool.from_previous_patch,
                partners,
            })
        },
    )
    .await
}

#[cfg(test)]
mod soul_tests {
    use super::*;

    fn row(element: &str, taken: bool, games: u32, wins: u32, first: i64) -> SoulRow {
        SoulRow {
            element: element.into(),
            taken,
            games,
            wins,
            first_ms: Some(first),
        }
    }

    #[test]
    fn a_side_under_the_minimum_is_not_given_but_still_counted() {
        let rows = [
            row("", false, 4, 2, 50),
            row("AIR", true, 2, 2, 60),
            row("FIRE", false, 3, 1, 40),
            row("FIRE", true, 12, 9, 20),
        ];
        let (games, no_soul, since, souls) = soul_records(&rows, 3);
        assert_eq!((games, no_soul, since), (21, 4, Some(20)));
        assert_eq!(
            souls,
            [SoulRecord {
                element: "FIRE".into(),
                taken: Some(SoulGames { games: 12, wins: 9 }),
                conceded: Some(SoulGames { games: 3, wins: 1 }),
            }]
        );
        assert_eq!(soul_records(&[], 3), (0, 0, None, Vec::new()));
    }
}
