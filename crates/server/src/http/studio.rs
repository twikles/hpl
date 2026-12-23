//! `GET /v1/studio`: a metric of the Data Studio, by champion or by rank.

use std::collections::HashMap;

use axum::extract::{Query, State};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Extension, Json, Router};
use hpl_shared::{
    Bracket, Role, StudioBy, StudioMetric, StudioResponse, StudioRow, Tier, TierRange,
};

use super::meta::{known_patches, parse_range};
use super::{ApiError, AppDeps};
use crate::db::StudioSum;
use crate::tierlist::TtlCache;

type Cache = TtlCache<StudioResponse>;

pub fn routes() -> Router<AppDeps> {
    Router::new()
        .route("/studio", get(studio))
        .layer(Extension(Cache::default()))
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

fn rows(metric: StudioMetric, by: StudioBy, sums: &[StudioSum]) -> Vec<StudioRow> {
    sums.iter()
        .filter(|s| s.games > 0)
        .map(|s| StudioRow {
            champion_id: (by == StudioBy::Champion).then_some(s.key),
            tier: (by == StudioBy::Tier)
                .then(|| u8::try_from(s.key).ok().and_then(Tier::from_rank))
                .flatten(),
            games: u32::try_from(s.games).unwrap_or(u32::MAX),
            value: s.total as f64 / s.games as f64,
            per_minute: (metric.per_minute() && s.seconds > 0)
                .then(|| s.total as f64 * 60.0 / s.seconds as f64),
        })
        .collect()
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
    let key = format!("{current:?}|{asked:?}");
    let repo = deps.repo.clone();
    let min_games = deps.cfg.min_games;
    let compute = move || {
        let known = known_patches(&repo)?;
        let patch = match current {
            Some(c) if known.contains(&c) => c,
            _ => known.first().cloned().unwrap_or_default(),
        };
        let Asked {
            metric,
            by,
            role,
            range,
        } = asked;
        let ranks = (range.min.min_tier().rank(), range.max_rank());
        let sums = repo.studio_sums(&patch, metric, by, role, ranks)?;
        Ok::<_, ApiError>(Some(StudioResponse {
            metric,
            by,
            role,
            bracket: range.min,
            bracket_max: range.max,
            since_ms: repo.studio_since(&patch, metric)?,
            patch,
            min_games,
            unit: metric.unit(),
            rows: rows(metric, by, &sums),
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
