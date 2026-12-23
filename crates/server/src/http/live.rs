//! Live game route: `GET /v1/live/{puuid}` (`?presence=true` for friend checks).

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::Response;
use axum::routing::get;
use axum::{Json, Router};
use hpl_shared::{LiveDetails, LiveGame, LoadingScreen};

use super::{bad_request, error_with_message, AppDeps};
use crate::live::LiveError;

pub fn routes() -> Router<AppDeps> {
    Router::new()
        .route("/live/{puuid}", get(live))
        .route("/live/{puuid}/players", get(players))
        .route("/live/{puuid}/loading", get(loading))
}

/// A puuid as Riot issues them (base64url, at most 100 characters).
pub(super) fn valid_puuid(p: &str) -> bool {
    (1..=100).contains(&p.len())
        && p.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub(super) fn live_error(e: LiveError) -> Response {
    match e {
        LiveError::NotInGame => error_with_message(
            StatusCode::NOT_FOUND,
            "not_in_game",
            "Ce joueur n'est pas en partie.".to_string(),
        ),
        LiveError::RateLimited => error_with_message(
            StatusCode::SERVICE_UNAVAILABLE,
            "rate_limited",
            "Quota de l'API Riot atteint, réessayez dans un instant.".to_string(),
        ),
        LiveError::Riot(e) => {
            tracing::warn!("API Riot : {}", crate::error_chain(&e));
            error_with_message(
                StatusCode::BAD_GATEWAY,
                "riot_unavailable",
                "L'API Riot ne répond pas, réessayez plus tard.".to_string(),
            )
        }
    }
}

#[derive(serde::Deserialize)]
struct LiveParams {
    /// Friend-list check: an answer up to two minutes old will do.
    #[serde(default)]
    presence: bool,
}

async fn live(
    State(deps): State<AppDeps>,
    Path(puuid): Path<String>,
    Query(params): Query<LiveParams>,
) -> Result<Json<LiveGame>, Response> {
    if !valid_puuid(&puuid) {
        return Err(bad_request("Identifiant de joueur invalide."));
    }
    let found = if params.presence {
        deps.live.presence(&puuid).await
    } else {
        deps.live.game(&puuid).await
    };
    found.map(|g| Json((*g).clone())).map_err(live_error)
}

async fn players(
    State(deps): State<AppDeps>,
    Path(puuid): Path<String>,
) -> Result<Json<LiveDetails>, Response> {
    if !valid_puuid(&puuid) {
        return Err(bad_request("Identifiant de joueur invalide."));
    }
    deps.live
        .details(&puuid)
        .await
        .map(Json)
        .map_err(live_error)
}

async fn loading(
    State(deps): State<AppDeps>,
    Path(puuid): Path<String>,
) -> Result<Json<LoadingScreen>, Response> {
    if !valid_puuid(&puuid) {
        return Err(bad_request("Identifiant de joueur invalide."));
    }
    deps.live
        .loading(&puuid)
        .await
        .map(Json)
        .map_err(live_error)
}
