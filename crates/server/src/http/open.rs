//! The gate of callers without a key (`OPEN_ACCESS=true`): bounded size,
//! rate per source and overall, few at once; then their request runs as a
//! [`crate::guest`] one.

use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::extract::Request;
use axum::http::{header, HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::Response;
use tokio::sync::Semaphore;

use super::{bad_request, error_with_message, guard};
use crate::config::AnonLimits;
use crate::guest::{self, Guests};

/// Path and query of a keyless request, at most: the app stays far below, and
/// some parameters end up in cache keys.
const MAX_URI: usize = 512;
/// Keyless requests handled at once (they can read a lot of the database).
const AT_ONCE: usize = 16;
/// How long one waits for its turn: the app sends a burst when it starts.
const TURN_WAIT: Duration = Duration::from_secs(5);

pub struct Gate {
    sources: guard::Window,
    total: guard::Window,
    running: Semaphore,
    guests: Arc<Guests>,
}

impl Gate {
    pub fn new(limits: AnonLimits) -> Self {
        Self {
            sources: guard::Window::new(limits.source_per_minute),
            total: guard::Window::new(limits.total_per_minute),
            running: Semaphore::new(AT_ONCE),
            guests: Arc::new(Guests::new(limits)),
        }
    }

    /// Counts the request; `false` past the share of its source or the total.
    fn admits(&self, req: &Request) -> bool {
        let source = guard::source(req.headers()).unwrap_or_default();
        let now = Instant::now();
        // The source first: one that is over its share uses none of the total.
        self.sources.allow(&source, now) && self.total.allow("", now)
    }

    /// A server without any access key: every feature, at the same pace as
    /// keyless callers elsewhere.
    pub async fn pace(&self, req: Request, next: Next) -> Response {
        if self.admits(&req) {
            next.run(req).await
        } else {
            too_many()
        }
    }

    pub async fn serve(&self, req: Request, next: Next) -> Response {
        if req
            .uri()
            .path_and_query()
            .is_some_and(|p| p.as_str().len() > MAX_URI)
        {
            return bad_request("Requête trop longue.");
        }
        if !self.admits(&req) {
            return too_many();
        }
        let Ok(Ok(_turn)) = tokio::time::timeout(TURN_WAIT, self.running.acquire()).await else {
            return too_many();
        };
        // The rotation is one Riot call a day, shared by everyone, and a
        // refusal would be remembered for all: it is not on the guests' budget.
        if req.uri().path() == "/rotation" {
            return next.run(req).await;
        }
        guest::scope(self.guests.clone(), next.run(req)).await
    }
}

pub(super) fn too_many() -> Response {
    let mut res = error_with_message(
        StatusCode::TOO_MANY_REQUESTS,
        "rate_limited",
        "Trop de demandes pour le moment. Réessayez dans une minute.".to_string(),
    );
    res.headers_mut().insert(
        header::RETRY_AFTER,
        HeaderValue::from(guard::WINDOW.as_secs()),
    );
    res
}
