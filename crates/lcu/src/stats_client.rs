//! HTTP client for the user's hpl-server (`GET /v1/stats/{championId}?role=&tier=&max=`).

use crate::region;
use hpl_shared::{
    ChampionStats, Region, Role, Settings, StatsErrorKind, TierRange, API_KEY_HEADER,
};
use std::future::Future;
use std::sync::{Arc, RwLock};
use std::time::Duration;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(20);
// Serveur public derrière un relais : la connexion (TCP + TLS, plusieurs
// adresses essayées à tour de rôle) demande plus que sur un réseau local.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(12);

#[derive(thiserror::Error, Debug, Clone, Copy, PartialEq, Eq)]
#[error("{0:?}")]
pub struct StatsError(pub StatsErrorKind);

/// Source of champion statistics (the hpl-server, or a fake in tests).
pub trait StatsSource: Send + Sync {
    fn stats(
        &self,
        champion_id: u32,
        role: Option<Role>,
        bracket: TierRange,
    ) -> impl Future<Output = Result<ChampionStats, StatsError>> + Send;

    /// The same stats, with the build played against the lane opponent among
    /// `enemies` when the server has enough games of it. `chosen`: the only
    /// one listed was named by the player, whatever his usual lane.
    fn versus(
        &self,
        champion_id: u32,
        role: Role,
        bracket: TierRange,
        enemies: Vec<u32>,
        chosen: bool,
    ) -> impl Future<Output = Result<ChampionStats, StatsError>> + Send {
        let _ = (champion_id, role, bracket, enemies, chosen);
        std::future::ready(Err(StatsError(StatsErrorKind::NoData)))
    }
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
            .redirect(crate::device::redirects())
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

    fn snapshot(&self) -> (String, String, Region) {
        let s = self.settings.read().unwrap_or_else(|e| e.into_inner());
        (
            normalize_server_url(&s.server_url),
            s.access_key.clone(),
            s.region,
        )
    }
}

/// Cleans a server address typed by the user: trims spaces and trailing `/`,
/// and adds the scheme when none is given: `https://` for a name on the
/// Internet (`hpl.example.org`), `http://` for a machine of the network or an
/// address with a port (`192.168.1.20:8787`). An empty address stays empty.
pub fn normalize_server_url(url: &str) -> String {
    let url = url.trim().trim_end_matches('/');
    if url.is_empty() || url.contains("://") {
        url.to_string()
    } else {
        let host = url.split('/').next().unwrap_or_default();
        let scheme = if on_the_internet(host) {
            "https"
        } else {
            "http"
        };
        format!("{scheme}://{url}")
    }
}

/// `host` is a full domain name, without a port.
fn on_the_internet(host: &str) -> bool {
    const LOCAL: [&str; 6] = ["local", "lan", "home", "internal", "localhost", "arpa"];
    host.rsplit_once('.').is_some_and(|(_, last)| {
        last.len() > 1
            && last.bytes().all(|b| b.is_ascii_alphabetic())
            && !LOCAL.contains(&last.to_ascii_lowercase().as_str())
    })
}

/// The hpl-server's answer for "no stats for this champion/role".
#[derive(serde::Deserialize)]
struct ErrorBody {
    error: String,
}

fn kind_for_status(status: u16, body: &str) -> StatsErrorKind {
    match status {
        // Only the hpl-server's own `{"error":"no_data"}` means no data; any
        // other 404 is a wrong address (another service answering).
        404 => match serde_json::from_str::<ErrorBody>(body) {
            Ok(b) if b.error == "no_data" => StatsErrorKind::NoData,
            _ => StatsErrorKind::Server,
        },
        401 => StatsErrorKind::Unauthorized,
        429 => StatsErrorKind::RateLimited,
        // 400, 503 (server unavailable), 5xx, anything unexpected.
        _ => StatsErrorKind::Server,
    }
}

impl StatsSource for StatsClient {
    async fn stats(
        &self,
        champion_id: u32,
        role: Option<Role>,
        bracket: TierRange,
    ) -> Result<ChampionStats, StatsError> {
        self.fetch(champion_id, role, bracket, &[], false).await
    }

    async fn versus(
        &self,
        champion_id: u32,
        role: Role,
        bracket: TierRange,
        enemies: Vec<u32>,
        chosen: bool,
    ) -> Result<ChampionStats, StatsError> {
        self.fetch(champion_id, Some(role), bracket, &enemies, chosen)
            .await
    }
}

impl StatsClient {
    async fn fetch(
        &self,
        champion_id: u32,
        role: Option<Role>,
        bracket: TierRange,
        enemies: &[u32],
        chosen: bool,
    ) -> Result<ChampionStats, StatsError> {
        let (base, key, region) = self.snapshot();
        let url = reqwest::Url::parse(&format!("{base}/v1/stats/{champion_id}"))
            .map_err(|_| StatsError(StatsErrorKind::Unreachable))?;
        let identity = crate::device::headers(&url);
        let mut req = self.http.get(url).headers(identity);
        if let Some(role) = role {
            req = req.query(&[("role", role)]);
        }
        req = req.query(&[("tier", bracket.min.as_param())]);
        if !enemies.is_empty() {
            let ids: Vec<String> = enemies.iter().map(u32::to_string).collect();
            req = req.query(&[("vs", ids.join(","))]);
            if chosen {
                req = req.query(&[("chosen", "1")]);
            }
        }
        // Upper bound (Auto); a server without bounds ignores it and answers
        // `bracket` and above, which `bracketMax` (absent) then reflects.
        if let Some(max) = bracket.max {
            req = req.query(&[("max", max.as_riot())]);
        }
        if region != Region::Euw {
            req = req.query(&[("region", region.param())]);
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
        if !region::honoured(region, status, resp.headers()) {
            return Err(StatsError(StatsErrorKind::Server));
        }
        if !status.is_success() {
            // A body that cannot be read is treated as empty (not no_data).
            let body = resp.text().await.unwrap_or_default();
            return Err(StatsError(kind_for_status(status.as_u16(), &body)));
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
