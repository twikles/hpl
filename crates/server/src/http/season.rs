//! Season routes: ask for the import, follow it, read the season figures.

use std::collections::HashMap;
use std::sync::Arc;

use axum::extract::{Path, Query, State};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use hpl_shared::{SeasonImport, SeasonStats};

use super::player::{parse_queue, valid_puuid};
use super::{bad_request, ApiError, AppDeps};
use crate::db::DbError;
use crate::player::service::now_ms;
use crate::season::Season;

pub fn routes() -> Router<AppDeps> {
    Router::new().route("/season/{puuid}", get(stats)).route(
        "/season/{puuid}/import",
        get(status).post(request).delete(unsubscribe),
    )
}

/// Checks the puuid, then runs `f` off the async workers (SQLite).
async fn on_season<T, F>(deps: &AppDeps, puuid: String, f: F) -> Result<Json<T>, Response>
where
    T: Send + 'static,
    F: FnOnce(&Season, &str, i64) -> Result<T, DbError> + Send + 'static,
{
    if !valid_puuid(&puuid) {
        return Err(bad_request("Identifiant de joueur invalide."));
    }
    let season: Arc<Season> = deps.season.clone();
    tokio::task::spawn_blocking(move || f(&season, &puuid, now_ms()))
        .await
        .map_err(|e| ApiError::Task(e).into_response())?
        .map(Json)
        .map_err(|e| ApiError::Db(e).into_response())
}

async fn request(
    State(deps): State<AppDeps>,
    Path(puuid): Path<String>,
) -> Result<Json<SeasonImport>, Response> {
    // Read here: the guest mark does not follow into the blocking task.
    let guest = crate::guest::current();
    on_season(&deps, puuid, move |s, p, now| {
        s.request_within(p, now, guest.as_deref().map(|g| &g.seasons))
    })
    .await
}

async fn status(
    State(deps): State<AppDeps>,
    Path(puuid): Path<String>,
) -> Result<Json<SeasonImport>, Response> {
    on_season(&deps, puuid, |s, p, _| s.status(p)).await
}

async fn unsubscribe(
    State(deps): State<AppDeps>,
    Path(puuid): Path<String>,
) -> Result<Json<SeasonImport>, Response> {
    // It gives up the player's games: keyless callers do it a few times a day.
    if crate::guest::current().is_some_and(|g| valid_puuid(&puuid) && !g.cancels.try_spend()) {
        return Err(super::open::too_many());
    }
    on_season(&deps, puuid, |s, p, now| s.unsubscribe(p, now)).await
}

async fn stats(
    State(deps): State<AppDeps>,
    Path(puuid): Path<String>,
    Query(q): Query<HashMap<String, String>>,
) -> Result<Json<SeasonStats>, Response> {
    let queue = parse_queue(&q)?;
    on_season(&deps, puuid, move |s, p, _| s.stats(p, queue)).await
}
