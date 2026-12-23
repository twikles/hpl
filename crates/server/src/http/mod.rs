//! HTTP API, split by domain: each module exposes `routes()`; this file holds
//! what they share (errors, dependencies, access-key check, assembly).

mod champion;
mod devices;
mod guard;
mod ladder;
mod live;
mod meta;
mod modes;
mod open;
mod player;
mod pros;
mod region;
mod reports;
mod season;
mod stats;
mod status;
mod studio;
mod wire;

use std::sync::{Arc, RwLock};
use std::time::Instant;

use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Extension, Json, Router};
use hpl_shared::{CrawlerStatus, API_KEY_HEADER};
use serde_json::json;

use crate::config::Config;
use crate::crawler::crawler::CrawlCounters;
use crate::db::{DbError, Repo};
use crate::ddragon::DDragon;
use crate::player::service::PlayerQueries;
use crate::reports::{ReportLimits, ReportStore};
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
    /// What the monitor found about this region.
    pub health: Arc<crate::ops::RegionHealth>,
}

pub fn router(deps: AppDeps) -> Router {
    router_with(deps, None)
}

/// Same routes, with Korea's own dependencies answering `region=kr`.
pub fn router_with(deps: AppDeps, korea: Option<AppDeps>) -> Router {
    let gates = Arc::new(Gates {
        failures: guard::Window::failures(),
        open: open::Gate::new(deps.cfg.anon),
    });
    // The same routes without the outer checks: those run once, before the
    // region is chosen, so keyless callers have one budget for both regions.
    let pros = pros::Pros::new(&deps, korea.as_ref());
    let status = status::Sources::new(&deps, korea.as_ref());
    let devices = devices::Devices::new(&deps);
    let known = devices.clone();
    // One store: reports are not per region.
    let store = Arc::new(ReportStore::new(
        &deps.cfg.reports_dir,
        ReportLimits::default(),
    ));
    let all = |status: status::Sources, pros: pros::Pros| {
        routes()
            .layer(Extension(pros))
            .layer(Extension(status))
            .layer(Extension(known.clone()))
            .layer(Extension(store.clone()))
    };
    let korea = korea.map(|k| all(status.clone(), pros.clone()).with_state(k));
    let v1 = all(status, pros)
        .route_layer(middleware::from_fn_with_state(korea, region::switch))
        // Inside the key check, so after its rate limits, and before the
        // region is chosen.
        .route_layer(middleware::from_fn_with_state(devices, devices::check))
        .route_layer(middleware::from_fn_with_state(
            (deps.clone(), gates),
            require_key,
        ))
        // Outside the key check, which therefore runs on every request; a
        // refusal is not a 200 and gets no tag.
        .route_layer(middleware::from_fn(wire::etag))
        .route_layer(wire::compression());
    Router::new()
        .route("/health", get(|| async { Json(json!({ "ok": true })) }))
        .nest("/v1", v1)
        .with_state(deps)
}

/// Every `/v1` route, one region's worth.
fn routes() -> Router<AppDeps> {
    Router::new()
        .merge(stats::routes())
        .merge(meta::routes())
        .merge(modes::routes())
        .merge(champion::routes())
        .merge(devices::routes())
        .merge(ladder::routes())
        .merge(live::routes())
        .merge(player::routes())
        .merge(season::routes())
        .merge(status::routes())
        .merge(studio::routes())
        .merge(pros::routes())
        .merge(reports::routes())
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

struct Gates {
    failures: guard::Window,
    open: open::Gate,
}

/// Lets key holders through as they are. With `OPEN_ACCESS`, everyone else
/// (no key, or one this server does not know, such as a revoked one an app
/// still sends) goes through the gate of [`open`]; otherwise it is a 401.
async fn require_key(
    State((deps, gates)): State<(AppDeps, Arc<Gates>)>,
    mut req: Request,
    next: Next,
) -> Result<Response, ApiError> {
    let open = deps.cfg.open_access;
    let keys = &deps.cfg.access_keys;
    if keys.is_empty() {
        return Ok(if open {
            gates.open.serve(req, next).await
        } else {
            next.run(req).await
        });
    }
    let given = req
        .headers()
        .get(API_KEY_HEADER)
        .map(|v| v.as_bytes())
        .unwrap_or_default();
    // No key is not a guess: nothing to compare, count or block.
    if open && given.is_empty() {
        return Ok(gates.open.serve(req, next).await);
    }
    let source = guard::source(req.headers());
    let now = Instant::now();
    let blocked = source
        .as_deref()
        .is_some_and(|s| gates.failures.blocked(s, now));
    if blocked && !open {
        return Ok(error_with_message(
            StatusCode::TOO_MANY_REQUESTS,
            "too_many_attempts",
            "Trop d'essais avec une mauvaise clé. Réessayez dans une minute.".to_string(),
        ));
    }
    // No early exit: every configured key is compared.
    let ok = !blocked
        && keys
            .iter()
            .fold(false, |acc, a| constant_time_eq(a.as_bytes(), given) | acc);
    if ok {
        req.extensions_mut().insert(devices::Keyed);
        return Ok(next.run(req).await);
    }
    if let Some(s) = source.as_deref().filter(|_| !blocked) {
        gates.failures.record(s, now);
    }
    if open {
        Ok(gates.open.serve(req, next).await)
    } else {
        Err(ApiError::Unauthorized)
    }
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
