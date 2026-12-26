//! HTTP API, split by domain: each module exposes `routes()`; this file holds
//! what they share (errors, dependencies, access-key check, assembly).

mod champion;
mod devices;
mod guard;
mod ladder;
mod live;
mod meta;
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
use std::time::{Duration, Instant};

use axum::extract::{MatchedPath, Request, State};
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
        keys: guard::Window::new(KEY_PER_MINUTE),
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
        .route_layer(wire::compression())
        // Around everything above, reading the body included: what is cut
        // here gives back what it held (a keyless turn).
        .route_layer(middleware::from_fn_with_state(DEADLINE, deadline))
        // Outermost: the whole time the caller waited.
        .route_layer(middleware::from_fn_with_state(SLOW, slow));
    Router::new()
        .route("/health", get(|| async { Json(json!({ "ok": true })) }))
        .nest("/v1", v1)
        .with_state(deps)
}

/// Past this, a request is worth a line in the log.
const SLOW: Duration = Duration::from_secs(1);

/// Longest a request may take. The app waits up to 45 s for a profile, so
/// nothing it still waits for is cut.
const DEADLINE: Duration = Duration::from_secs(50);

async fn deadline(State(limit): State<Duration>, req: Request, next: Next) -> Response {
    tokio::time::timeout(limit, next.run(req))
        .await
        .unwrap_or_else(|_| {
            error_with_message(
                StatusCode::SERVICE_UNAVAILABLE,
                "timeout",
                "La demande a pris trop de temps. Réessayez.".to_string(),
            )
        })
}

/// Names a slow request by its route, never by its address: that one holds
/// player names, and may hold a key.
async fn slow(State(limit): State<Duration>, req: Request, next: Next) -> Response {
    let route = req.extensions().get::<MatchedPath>().cloned();
    let started = Instant::now();
    let response = next.run(req).await;
    let took = started.elapsed();
    if took > limit {
        let route = route.as_ref().map_or("?", MatchedPath::as_str);
        let ms = u64::try_from(took.as_millis()).unwrap_or(u64::MAX);
        tracing::warn!(route, ms, "slow request");
    }
    response
}

/// Every `/v1` route, one region's worth.
fn routes() -> Router<AppDeps> {
    Router::new()
        .merge(stats::routes())
        .merge(meta::routes())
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

/// Requests per minute with one key, which several people may share: far above
/// what their apps send, it stops a runaway program.
const KEY_PER_MINUTE: u32 = 1200;

struct Gates {
    failures: guard::Window,
    open: open::Gate,
    /// By position of the key in `ACCESS_KEYS`.
    keys: guard::Window,
}

/// Lets key holders through, at a pace. With `OPEN_ACCESS`, everyone else
/// (no key, or one this server does not know, such as a revoked one an app
/// still sends) goes through the gate of [`open`]; otherwise it is a 401.
async fn require_key(
    State((deps, gates)): State<(AppDeps, Arc<Gates>)>,
    req: Request,
    next: Next,
) -> Result<Response, ApiError> {
    let open = deps.cfg.open_access;
    let keys = &deps.cfg.access_keys;
    if keys.is_empty() {
        return Ok(if open {
            gates.open.serve(req, next).await
        } else {
            gates.open.pace(req, next).await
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
    let mut used = None;
    for (i, key) in keys.iter().enumerate() {
        if constant_time_eq(key.as_bytes(), given) {
            used = Some(i);
        }
    }
    if let Some(i) = used.filter(|_| !blocked) {
        return Ok(if gates.keys.allow(&i.to_string(), now) {
            next.run(req).await
        } else {
            open::too_many()
        });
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
    use super::*;

    /// What the log received.
    #[derive(Clone, Default)]
    struct Log(Arc<std::sync::Mutex<Vec<u8>>>);

    impl std::io::Write for Log {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(buf);
            Ok(buf.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    async fn log_of(limit: Duration, uri: &str) -> String {
        use tower::ServiceExt;
        let log = Log::default();
        let writer = log.clone();
        let _guard = tracing::subscriber::set_default(
            tracing_subscriber::fmt()
                .with_writer(move || writer.clone())
                .with_ansi(false)
                .finish(),
        );
        let app = Router::new().nest(
            "/v1",
            Router::new()
                .route("/player/{name}/{tag}", get(|| async { "ok" }))
                .route_layer(middleware::from_fn_with_state(limit, slow)),
        );
        let req = Request::builder()
            .uri(uri)
            .header(API_KEY_HEADER, "secret-key")
            .body(axum::body::Body::empty())
            .unwrap();
        assert_eq!(app.oneshot(req).await.unwrap().status(), StatusCode::OK);
        let out = log.0.lock().unwrap().clone();
        String::from_utf8(out).unwrap()
    }

    #[tokio::test]
    async fn a_slow_request_is_told_by_its_route_and_nothing_else() {
        let uri = "/v1/player/Someone/EUW?key=secret-key";
        let log = log_of(Duration::ZERO, uri).await;
        assert!(log.contains("WARN"), "{log}");
        assert!(log.contains("/v1/player/{name}/{tag}"), "{log}");
        assert!(!log.contains("Someone") && !log.contains("secret"), "{log}");
        assert_eq!(log_of(Duration::from_secs(60), uri).await, "");
    }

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
