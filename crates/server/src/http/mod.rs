//! HTTP API, split by domain: each module exposes `routes()`; this file holds
//! what they share (errors, dependencies, access-key check, assembly).

mod champion;
mod guard;
mod ladder;
mod live;
mod meta;
mod player;
mod season;
mod stats;

use std::sync::{Arc, RwLock};
use std::time::Instant;

use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use hpl_shared::{CrawlerStatus, API_KEY_HEADER};
use serde_json::json;

use crate::config::Config;
use crate::crawler::crawler::CrawlCounters;
use crate::db::{DbError, Repo};
use crate::ddragon::DDragon;
use crate::player::service::PlayerQueries;
use crate::riot::rate_limiter::RateLimiter;
use crate::rotation::RotationQueries;

pub use stats::StatsService;

#[derive(Debug, thiserror::Error)]
pub enum ApiError {
    #[error("bad request")]
    BadRequest,
    #[error("unauthorized")]
    Unauthorized,
    #[error("current patch unavailable")]
    Unavailable,
    #[error("database: {0}")]
    Db(#[from] DbError),
    #[error("blocking task failed: {0}")]
    Task(#[from] tokio::task::JoinError),
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, code) = match &self {
            ApiError::BadRequest => (StatusCode::BAD_REQUEST, "bad_request"),
            ApiError::Unauthorized => (StatusCode::UNAUTHORIZED, "unauthorized"),
            ApiError::Unavailable => (StatusCode::SERVICE_UNAVAILABLE, "unavailable"),
            ApiError::Db(e) => {
                tracing::error!("database error: {e}");
                (StatusCode::INTERNAL_SERVER_ERROR, "internal")
            }
            ApiError::Task(e) => {
                tracing::error!("blocking task error: {e}");
                (StatusCode::INTERNAL_SERVER_ERROR, "internal")
            }
        };
        (status, Json(json!({ "error": code }))).into_response()
    }
}

#[derive(Clone)]
pub struct AppDeps {
    pub stats: Arc<StatsService>,
    pub repo: Arc<Repo>,
    pub ddragon: Arc<DDragon>,
    pub crawler_status: Arc<RwLock<CrawlerStatus>>,
    /// Counters of the crawler (since startup) and of the shared Riot limiter.
    pub crawl_counters: Arc<CrawlCounters>,
    pub limiter: Arc<RateLimiter>,
    pub cfg: Arc<Config>,
    pub players: Arc<dyn PlayerQueries>,
    pub rotation: Arc<dyn RotationQueries>,
    pub live: Arc<dyn crate::live::LiveQueries>,
    pub season: Arc<crate::season::Season>,
}

pub fn router(deps: AppDeps) -> Router {
    let failures = Arc::new(guard::Failures::default());
    let v1 = Router::new()
        .merge(stats::routes())
        .merge(meta::routes())
        .merge(champion::routes())
        .merge(ladder::routes())
        .merge(live::routes())
        .merge(player::routes())
        .merge(season::routes())
        .route_layer(middleware::from_fn_with_state(
            (deps.clone(), failures),
            require_key,
        ));
    Router::new()
        .route("/health", get(|| async { Json(json!({ "ok": true })) }))
        .nest("/v1", v1)
        .with_state(deps)
}

/// Equality that takes the same time whatever the position of the first
/// differing byte (or the lengths): every byte of the longer input is visited.
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    let mut diff = a.len() ^ b.len();
    for i in 0..a.len().max(b.len()) {
        let x = a.get(i).copied().unwrap_or(0);
        let y = b.get(i).copied().unwrap_or(0);
        diff |= usize::from(x ^ y);
    }
    std::hint::black_box(diff) == 0
}

async fn require_key(
    State((deps, failures)): State<(AppDeps, Arc<guard::Failures>)>,
    req: Request,
    next: Next,
) -> Result<Response, ApiError> {
    if !deps.cfg.access_keys.is_empty() {
        let source = req
            .headers()
            .get("x-forwarded-for")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.rsplit(',').next())
            .map(|v| v.trim().to_string());
        let now = Instant::now();
        if source.as_deref().is_some_and(|s| failures.blocked(s, now)) {
            return Ok(error_with_message(
                StatusCode::TOO_MANY_REQUESTS,
                "too_many_attempts",
                "Trop d'essais avec une mauvaise clé. Réessayez dans une minute.".to_string(),
            ));
        }
        let given = req
            .headers()
            .get(API_KEY_HEADER)
            .map(|v| v.as_bytes())
            .unwrap_or_default();
        // No early exit: every configured key is compared.
        let ok = deps
            .cfg
            .access_keys
            .iter()
            .fold(false, |acc, a| constant_time_eq(a.as_bytes(), given) | acc);
        if !ok {
            if let Some(s) = source.as_deref() {
                failures.record(s, now);
            }
            return Err(ApiError::Unauthorized);
        }
    }
    Ok(next.run(req).await)
}

/// `{"error": code, "message": French text}` with `status`.
fn error_with_message(status: StatusCode, code: &str, message: String) -> Response {
    (status, Json(json!({ "error": code, "message": message }))).into_response()
}

fn bad_request(message: &str) -> Response {
    error_with_message(StatusCode::BAD_REQUEST, "bad_request", message.to_string())
}

#[cfg(test)]
mod tests {
    use super::constant_time_eq;

    #[test]
    fn constant_time_eq_matches_plain_equality() {
        assert!(constant_time_eq(b"secret", b"secret"));
        assert!(!constant_time_eq(b"secret", b"secreT"));
        assert!(!constant_time_eq(b"secret", b"secre"));
        assert!(!constant_time_eq(b"", b"x"));
        assert!(constant_time_eq(b"", b""));
        // Same bytes once zero-padded: only the length check tells them apart.
        assert!(!constant_time_eq(b"x", b"x\0"));
        assert!(!constant_time_eq(b"x\0", b"x"));
    }
}
