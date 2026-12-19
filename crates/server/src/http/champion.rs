//! Champion pages computed over the stored games (no Riot call):
//! `GET /v1/champion/{id}/patches?role=&tier=&max=`.

use std::collections::HashMap;
use std::sync::Arc;

use axum::extract::{Path, Query, State};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use hpl_shared::{ChampionTrend, Role};

use super::meta::{known_patches, parse_range};
use super::{ApiError, AppDeps};
use crate::tierlist::TtlCache;
use crate::trend::point;

/// Newest patches shown on a curve (the archive grows by one per patch).
pub const MAX_POINTS: usize = 30;

/// Answers cached 10 minutes (bounded: expired entries go on each store).
#[derive(Default)]
pub struct ChampionCaches {
    pub trends: TtlCache<ChampionTrend>,
}

pub fn routes() -> Router<AppDeps> {
    Router::new().route("/champion/{id}/patches", get(patches))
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
    if let Some(hit) = deps.stats.champions.trends.get(&key) {
        return Ok(Json((*hit).clone()));
    }
    let repo = deps.repo.clone();
    let min_games = deps.cfg.min_games;
    let trend = tokio::task::spawn_blocking(move || {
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
        Ok::<_, ApiError>(ChampionTrend {
            champion_id,
            role,
            bracket: range.min,
            bracket_max: range.max,
            points,
        })
    })
    .await
    .map_err(|e| ApiError::from(e).into_response())?
    .map_err(IntoResponse::into_response)?;
    // No point on any patch: the champion is unknown to the stored games.
    if trend.points.is_empty() {
        return Err((
            axum::http::StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "no_data" })),
        )
            .into_response());
    }
    let trend = Arc::new(trend);
    deps.stats.champions.trends.put(key, trend.clone());
    Ok(Json((*trend).clone()))
}
