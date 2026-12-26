//! `GET /v1/studio`: a metric of the Chiffres page, by champion or by rank.

use std::collections::HashMap;

use axum::extract::{Query, State};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Extension, Json, Router};
use hpl_shared::{
    Bracket, Role, StudioBan, StudioBy, StudioIcon, StudioMetric, StudioOverview, StudioRankGames,
    StudioResponse, StudioRow, StudioSide, Tier, TierRange,
};

use super::meta::{known_patches, parse_range};
use super::{ApiError, AppDeps};
use crate::db::StudioSum;
use crate::tierlist::TtlCache;

type Cache = TtlCache<StudioResponse>;

pub fn routes() -> Router<AppDeps> {
    Router::new()
        .route("/studio", get(studio))
        .route("/studio/overview", get(overview))
        .layer(Extension(Cache::default()))
        .layer(Extension(OverviewCache::default()))
}

type OverviewCache = TtlCache<StudioOverview>;

/// Champions and icons listed.
const TOP: usize = 15;
/// An icon fewer players hold is left out: it could point at one of them.
const ICON_MIN_PLAYERS: u32 = 5;

/// The patch asked when the server has it, else the current one, else the
/// newest.
fn pick_patch(known: &[String], wanted: Option<String>, current: Option<String>) -> String {
    match wanted.filter(|p| known.contains(p)).or(current) {
        Some(c) if known.contains(&c) => c,
        _ => known.first().cloned().unwrap_or_default(),
    }
}

async fn overview(
    State(deps): State<AppDeps>,
    Extension(cache): Extension<OverviewCache>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<StudioOverview>, Response> {
    let current = deps
        .ddragon
        .current_patch()
        .await
        .ok()
        .filter(|p| !p.is_empty());
    let wanted = q.get("patch").cloned();
    let key = format!("{current:?}|{wanted:?}");
    let repo = deps.repo.clone();
    let compute = move || {
        let known = known_patches(&repo)?;
        let patch = pick_patch(&known, wanted, current);
        let ranks: Vec<StudioRankGames> = repo
            .studio_rank_games(&patch)?
            .into_iter()
            .filter_map(|(rank, games)| {
                Some(StudioRankGames {
                    tier: Tier::from_rank(u8::try_from(rank).ok()?)?,
                    games: count(games),
                })
            })
            .collect();
        let mut bans: Vec<StudioBan> = repo
            .patch_figures(&patch, Bracket::All, None)?
            .bans
            .into_iter()
            .map(|(champion_id, n)| StudioBan {
                champion_id,
                bans: count(n),
            })
            .collect();
        bans.sort_by(|a, b| b.bans.cmp(&a.bans).then(a.champion_id.cmp(&b.champion_id)));
        bans.truncate(TOP);
        let mut hours = Vec::new();
        for (hour, games) in repo.studio_hours(&patch)? {
            if let Ok(hour @ 0..24) = usize::try_from(hour) {
                hours.resize(24, 0);
                hours[hour] = count(games);
            }
        }
        let (icons, icon_players) = repo.studio_icons(ICON_MIN_PLAYERS, TOP as u32)?;
        let icons = icons
            .into_iter()
            .filter_map(|(id, players)| {
                Some(StudioIcon {
                    icon_id: u32::try_from(id).ok()?,
                    players: count(players),
                })
            })
            .collect();
        Ok::<_, ApiError>(Some(StudioOverview {
            matches: ranks
                .iter()
                .fold(0u32, |sum, r| sum.saturating_add(r.games)),
            patch,
            patches: known,
            ranks,
            bans,
            hours,
            icons,
            icon_players: count(icon_players),
        }))
    };
    let out = cache
        .get_or_compute(key, compute)
        .await
        .map_err(IntoResponse::into_response)?;
    let out = out.ok_or_else(|| ApiError::BadRequest.into_response())?;
    Ok(Json((*out).clone()))
}

/// What the query asks for.
#[derive(Debug, PartialEq)]
struct Asked {
    metric: StudioMetric,
    by: StudioBy,
    role: Option<Role>,
    range: TierRange,
}

/// `None` for anything not valid. By rank, every rank unless the query narrows.
fn parse(q: &HashMap<String, String>) -> Option<Asked> {
    let metric = StudioMetric::parse(q.get("metric")?)?;
    let by = match q.get("by").map(String::as_str) {
        None | Some("champion") => StudioBy::Champion,
        Some("tier") => StudioBy::Tier,
        Some(_) => return None,
    };
    let role = match q.get("role") {
        None => None,
        Some(r) => Some(serde_json::from_value(serde_json::Value::String(r.clone())).ok()?),
    };
    let mut range = parse_range(q).ok()?;
    if by == StudioBy::Tier && !q.contains_key("tier") {
        range.min = Bracket::All;
    }
    Some(Asked {
        metric,
        by,
        role,
        range,
    })
}

fn count(n: u64) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

/// `(mine, theirs)` of the sided games: blue, then red.
fn sides(s: &StudioSum) -> [(u64, u64); 2] {
    [
        (s.blue_games, s.blue_total),
        (
            s.sided_games.saturating_sub(s.blue_games),
            s.sided_total.saturating_sub(s.blue_total),
        ),
    ]
}

fn rows(metric: StudioMetric, by: StudioBy, sums: &[StudioSum]) -> Vec<StudioRow> {
    sums.iter()
        .filter(|s| s.games > 0)
        .map(|s| {
            let [blue, red] = sides(s).map(|(games, total)| {
                (games > 0).then(|| StudioSide {
                    games: count(games),
                    value: total as f64 / games as f64,
                })
            });
            StudioRow {
                champion_id: (by == StudioBy::Champion).then_some(s.key),
                tier: (by == StudioBy::Tier)
                    .then(|| u8::try_from(s.key).ok().and_then(Tier::from_rank))
                    .flatten(),
                games: count(s.games),
                value: s.total as f64 / s.games as f64,
                per_minute: (metric.per_minute() && s.seconds > 0)
                    .then(|| s.total as f64 * 60.0 / s.seconds as f64),
                blue,
                red,
            }
        })
        .collect()
}

/// (kills + assists) / deaths, from the sums of the three.
fn kda_rows(
    by: StudioBy,
    kills: &[StudioSum],
    deaths: &[StudioSum],
    assists: &[StudioSum],
) -> Vec<StudioRow> {
    let of = |sums: &[StudioSum], key: u32| sums.iter().position(|s| s.key == key);
    let ratio = |k: u64, a: u64, d: u64| (k + a) as f64 / d.max(1) as f64;
    let mut out = rows(StudioMetric::Deaths, by, deaths);
    let kept = deaths.iter().filter(|s| s.games > 0);
    for (row, d) in out.iter_mut().zip(kept) {
        let (Some(k), Some(a)) = (of(kills, d.key), of(assists, d.key)) else {
            row.games = 0;
            continue;
        };
        let (k, a) = (&kills[k], &assists[a]);
        row.value = ratio(k.total, a.total, d.total);
        let [blue, red] = [0, 1].map(|i| {
            let (games, deaths) = sides(d)[i];
            (games > 0).then(|| StudioSide {
                games: count(games),
                value: ratio(sides(k)[i].1, sides(a)[i].1, deaths),
            })
        });
        (row.blue, row.red) = (blue, red);
    }
    out.retain(|r| r.games > 0);
    out
}

async fn studio(
    State(deps): State<AppDeps>,
    Extension(cache): Extension<Cache>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<StudioResponse>, Response> {
    let bad = || ApiError::BadRequest.into_response();
    let asked = parse(&q).ok_or_else(bad)?;
    let current = deps
        .ddragon
        .current_patch()
        .await
        .ok()
        .filter(|p| !p.is_empty());
    let wanted = q.get("patch").cloned();
    let key = format!("{current:?}|{wanted:?}|{asked:?}");
    let repo = deps.repo.clone();
    let min_games = deps.cfg.min_games;
    let compute = move || {
        let known = known_patches(&repo)?;
        let patch = pick_patch(&known, wanted, current);
        let Asked {
            metric,
            by,
            role,
            range,
        } = asked;
        let ranks = (range.min.min_tier().rank(), range.max_rank());
        let sums = |m| repo.studio_sums(&patch, m, by, role, ranks);
        let (table, counted) = if metric == StudioMetric::Kda {
            let (k, d, a) = (
                sums(StudioMetric::Kills)?,
                sums(StudioMetric::Deaths)?,
                sums(StudioMetric::Assists)?,
            );
            (kda_rows(by, &k, &d, &a), StudioMetric::Deaths)
        } else {
            (rows(metric, by, &sums(metric)?), metric)
        };
        Ok::<_, ApiError>(Some(StudioResponse {
            metric,
            by,
            role,
            bracket: range.min,
            bracket_max: range.max,
            since_ms: repo.studio_since(&patch, counted)?,
            patch,
            min_games,
            unit: metric.unit(),
            rows: table,
            patches: known,
        }))
    };
    let out = cache
        .get_or_compute(key, compute)
        .await
        .map_err(IntoResponse::into_response)?;
    let out = out.ok_or_else(bad)?;
    Ok(Json((*out).clone()))
}

#[cfg(test)]
mod tests {
    use hpl_shared::{Bracket, Tier};

    use super::*;

    fn q(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    #[test]
    fn an_unknown_metric_axis_or_role_is_refused() {
        for bad in [
            vec![],
            vec![("metric", "elo")],
            vec![("metric", "kills"), ("by", "player")],
            vec![("metric", "kills"), ("role", "feeder")],
            vec![("metric", "kills"), ("tier", "WOOD")],
        ] {
            assert_eq!(parse(&q(&bad)), None, "{bad:?}");
        }
        let asked = parse(&q(&[("metric", "cs_15"), ("role", "mid")])).unwrap();
        assert_eq!(asked.metric, StudioMetric::Cs15);
        assert_eq!(asked.by, StudioBy::Champion);
        assert_eq!(asked.role, Some(Role::Mid));
        assert_eq!(asked.range.min, Bracket::Diamond, "the usual default");
    }

    #[test]
    fn by_rank_covers_every_rank_unless_asked() {
        let all = parse(&q(&[("metric", "kills"), ("by", "tier")])).unwrap();
        assert_eq!(all.range.min.min_tier(), Tier::Iron);
        assert_eq!(all.range.max, None);
        let gold = parse(&q(&[("metric", "kills"), ("by", "tier"), ("tier", "GOLD")])).unwrap();
        assert_eq!(gold.range.min, Bracket::Gold);
    }

    #[test]
    fn a_row_is_an_average_or_a_share_with_its_games() {
        let sums = [StudioSum {
            key: 6,
            games: 4,
            total: 800,
            seconds: 7200,
            sided_games: 4,
            sided_total: 800,
            blue_games: 1,
            blue_total: 100,
        }];
        let cs = rows(StudioMetric::Cs, StudioBy::Champion, &sums);
        assert_eq!(cs[0].champion_id, Some(6));
        assert_eq!(cs[0].tier, None);
        assert_eq!((cs[0].games, cs[0].value), (4, 200.0));
        assert_eq!(cs[0].per_minute, Some(800.0 / 120.0));
        let by_tier = rows(StudioMetric::Kills, StudioBy::Tier, &sums);
        assert_eq!(by_tier[0].tier, Some(Tier::Diamond));
        assert_eq!(by_tier[0].champion_id, None);
        assert_eq!(by_tier[0].per_minute, None);
    }
}
