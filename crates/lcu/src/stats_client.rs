//! HTTP client for the user's hpl-server (`GET /v1/stats/{championId}?role=`).

use hpl_shared::{ChampionStats, Role, Settings, StatsErrorKind, API_KEY_HEADER};
use std::future::Future;
use std::sync::{Arc, RwLock};
use std::time::Duration;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(5);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(2);

#[derive(thiserror::Error, Debug, Clone, Copy, PartialEq, Eq)]
#[error("{0:?}")]
pub struct StatsError(pub StatsErrorKind);

/// Source of champion statistics (the hpl-server, or a fake in tests).
pub trait StatsSource: Send + Sync {
    fn stats(
        &self,
        champion_id: u32,
        role: Option<Role>,
    ) -> impl Future<Output = Result<ChampionStats, StatsError>> + Send;
}

/// Reads `server_url` / `access_key` from the shared settings on every request,
/// so settings edits apply without rebuilding the client.
pub struct StatsClient {
    http: reqwest::Client,
    settings: Arc<RwLock<Settings>>,
}

impl StatsClient {
    pub fn new(settings: Arc<RwLock<Settings>>) -> Self {
        Self::with_timeouts(settings, REQUEST_TIMEOUT, CONNECT_TIMEOUT)
    }

    #[doc(hidden)]
    pub fn with_timeouts(
        settings: Arc<RwLock<Settings>>,
        timeout: Duration,
        connect_timeout: Duration,
    ) -> Self {
        let http = reqwest::Client::builder()
            .timeout(timeout)
            .connect_timeout(connect_timeout)
            .build()
            .unwrap_or_else(|e| {
                // Static options: should not fail. Fall back to a default client
                // (no timeouts) rather than panicking.
                tracing::error!("failed to build stats http client: {e}");
                reqwest::Client::default()
            });
        Self { http, settings }
    }

    fn snapshot(&self) -> (String, String) {
        let s = self.settings.read().unwrap_or_else(|e| e.into_inner());
        (
            s.server_url.trim_end_matches('/').to_string(),
            s.access_key.clone(),
        )
    }
}

fn kind_for_status(status: u16) -> StatsErrorKind {
    match status {
        404 => StatsErrorKind::NoData,
        401 => StatsErrorKind::Unauthorized,
        // 400, 503 (server unavailable), 5xx, anything unexpected.
        _ => StatsErrorKind::Server,
    }
}

impl StatsSource for StatsClient {
    async fn stats(
        &self,
        champion_id: u32,
        role: Option<Role>,
    ) -> Result<ChampionStats, StatsError> {
        let (base, key) = self.snapshot();
        let mut req = self.http.get(format!("{base}/v1/stats/{champion_id}"));
        if let Some(role) = role {
            req = req.query(&[("role", role)]);
        }
        if !key.is_empty() {
            req = req.header(API_KEY_HEADER, key);
        }
        // Any transport failure (refused, timeout, DNS, bad URL) means the
        // server can't be reached from here.
        let resp = req.send().await.map_err(|e| {
            tracing::debug!("stats request failed: {e}");
            StatsError(StatsErrorKind::Unreachable)
        })?;
        let status = resp.status();
        if !status.is_success() {
            return Err(StatsError(kind_for_status(status.as_u16())));
        }
        resp.json::<ChampionStats>().await.map_err(|e| {
            tracing::warn!("stats body could not be read: {e}");
            if e.is_timeout() {
                StatsError(StatsErrorKind::Unreachable)
            } else {
                StatsError(StatsErrorKind::Server)
            }
        })
    }
}
