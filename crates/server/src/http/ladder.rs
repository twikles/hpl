//! `GET /v1/leaderboard?queue=solo|flex&role=&region=&limit=&offset=`: reads the
//! ladder cache kept by the background task (no Riot call here). The podium
//! (places 1 to 3) is always returned; `offset` and `limit` page the places
//! from the 4th on, so `offset=0` starts at place 4.

use std::collections::HashMap;

use axum::extract::{Query, State};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use hpl_shared::{LadderQueue, LadderResponse, Role};

use super::{ApiError, AppDeps};
use crate::ladder::{build_response, LIMIT_DEFAULT, LIMIT_MAX, OFFSET_MAX};

pub fn routes() -> Router<AppDeps> {
    Router::new().route("/leaderboard", get(leaderboard))
}

async fn leaderboard(
    State(deps): State<AppDeps>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<LadderResponse>, Response> {
    let bad = || ApiError::BadRequest.into_response();
    let queue = match q.get("queue") {
        None => LadderQueue::Solo,
        Some(s) => LadderQueue::parse(s).ok_or_else(bad)?,
    };
    // One region for now: the platform this server crawls.
    let region = deps.cfg.platform.clone();
    if q.get("region")
        .is_some_and(|r| !r.eq_ignore_ascii_case(&region))
    {
        return Err(bad());
    }
    let role = match q.get("role") {
        None => None,
        Some(r) => Some(
            serde_json::from_value::<Role>(serde_json::Value::String(r.clone()))
                .map_err(|_| bad())?,
        ),
    };
    let limit = match q.get("limit") {
        None => LIMIT_DEFAULT,
        Some(l) => l
            .parse::<usize>()
            .ok()
            .filter(|n| (1..=LIMIT_MAX).contains(n))
            .ok_or_else(bad)?,
    };
    let offset = match q.get("offset") {
        None => 0,
        Some(o) => o
            .parse::<usize>()
            .ok()
            .filter(|n| *n <= OFFSET_MAX)
            .ok_or_else(bad)?,
    };
    let repo = deps.repo.clone();
    let out = tokio::task::spawn_blocking(move || {
        build_response(&repo, queue, &region, role, limit, offset)
    })
    .await
    .map_err(|e| ApiError::from(e).into_response())?
    .map_err(|e| ApiError::from(e).into_response())?;
    Ok(Json(out))
}
