//! HTTP client for the user's hpl-server (`GET /v1/stats/{championId}?role=&tier=&max=`).

use crate::region;
use hpl_shared::{
    AramBuild, ChampionStats, ModeChampionStats, Region, Role, Settings, StatsErrorKind, TierRange,
    API_KEY_HEADER,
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
    /// `enemies` when the server has enough games of it.
    fn versus(
        &self,
        champion_id: u32,
        role: Role,
        bracket: TierRange,
        enemies: Vec<u32>,
    ) -> impl Future<Output = Result<ChampionStats, StatsError>> + Send {
        let _ = (champion_id, role, bracket, enemies);
        std::future::ready(Err(StatsError(StatsErrorKind::NoData)))
    }

    /// The most played ARAM choices; `NoData` when the server has none.
    fn aram(&self, champion_id: u32) -> impl Future<Output = Result<AramBuild, StatsError>> + Send {
        let _ = champion_id;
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
            .default_headers(crate::device::headers())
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
/// and prepends `http://` when no scheme is given (`192.168.1.20:8787`).
/// An empty address stays empty.
pub fn normalize_server_url(url: &str) -> String {
    let url = url.trim().trim_end_matches('/');
    if url.is_empty() || url.contains("://") {
        url.to_string()
    } else {
        format!("http://{url}")
    }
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
        self.fetch(champion_id, role, bracket, &[]).await
    }

    async fn versus(
        &self,
        champion_id: u32,
        role: Role,
        bracket: TierRange,
        enemies: Vec<u32>,
    ) -> Result<ChampionStats, StatsError> {
        self.fetch(champion_id, Some(role), bracket, &enemies).await
    }

    async fn aram(&self, champion_id: u32) -> Result<AramBuild, StatsError> {
        let (base, key, region) = self.snapshot();
        let mut req = self
            .http
            .get(format!("{base}/v1/modes/aram/champion/{champion_id}"));
        if region != Region::Euw {
            req = req.query(&[("region", region.param())]);
        }
        if !key.is_empty() {
            req = req.header(API_KEY_HEADER, key);
        }
        let resp = req.send().await.map_err(|e| {
            tracing::debug!("aram request failed: {e}");
            StatsError(StatsErrorKind::Unreachable)
        })?;
        let status = resp.status();
        if !region::honoured(region, status, resp.headers()) {
            return Err(StatsError(StatsErrorKind::Server));
        }
        // A server from before the ARAM figures has none.
        if status.as_u16() == 404 {
            return Err(StatsError(StatsErrorKind::NoData));
        }
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            return Err(StatsError(kind_for_status(status.as_u16(), &body)));
        }
        let stats = resp.json::<ModeChampionStats>().await.map_err(|e| {
            tracing::warn!("aram body could not be read: {e}");
            StatsError(StatsErrorKind::Server)
        })?;
        aram_build(&stats).ok_or(StatsError(StatsErrorKind::NoData))
    }
}

/// Items written for ARAM, the most held first.
const ARAM_ITEMS: usize = 6;

/// The most played spells and items; `None` when there is neither.
pub fn aram_build(stats: &ModeChampionStats) -> Option<AramBuild> {
    let spells = stats
        .spells
        .iter()
        .filter_map(|c| Some((c.games, <[u32; 2]>::try_from(c.ids.as_slice()).ok()?)))
        .max_by_key(|(games, _)| *games)
        .map(|(_, ids)| ids);
    let mut held: Vec<_> = stats
        .final_items
        .iter()
        .filter_map(|c| Some((c.games, *c.ids.first()?)))
        .collect();
    held.sort_by_key(|(games, id)| (std::cmp::Reverse(*games), *id));
    let items: Vec<u32> = held
        .into_iter()
        .take(ARAM_ITEMS)
        .map(|(_, id)| id)
        .collect();
    if spells.is_none() && items.is_empty() {
        return None;
    }
    Some(AramBuild {
        champion_id: stats.champion_id,
        patch: stats.patch.clone(),
        games: u32::try_from(stats.games).unwrap_or(u32::MAX),
        low_data: stats.low_data,
        spells,
        items,
    })
}

impl StatsClient {
    async fn fetch(
        &self,
        champion_id: u32,
        role: Option<Role>,
        bracket: TierRange,
        enemies: &[u32],
    ) -> Result<ChampionStats, StatsError> {
        let (base, key, region) = self.snapshot();
        let mut req = self.http.get(format!("{base}/v1/stats/{champion_id}"));
        if let Some(role) = role {
            req = req.query(&[("role", role)]);
        }
        req = req.query(&[("tier", bracket.min.as_param())]);
        if !enemies.is_empty() {
            let ids: Vec<String> = enemies.iter().map(u32::to_string).collect();
            req = req.query(&[("vs", ids.join(","))]);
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

#[cfg(test)]
mod aram_tests {
    use super::*;
    use hpl_shared::{GameMode, ModeChoice};

    fn choice(ids: &[u32], games: u64) -> ModeChoice {
        ModeChoice {
            ids: ids.to_vec(),
            games,
            wins: 0,
        }
    }

    #[test]
    fn the_most_played_spells_and_items_make_the_aram_build() {
        let mut stats = ModeChampionStats {
            mode: GameMode::Aram,
            patch: "26.10".into(),
            champion_id: 103,
            role: None,
            matches: 900,
            since_ms: None,
            games: 80,
            wins: 40,
            presence: 0.1,
            pentas: 0,
            low_data: false,
            min_games: 30,
            min_choice_games: 5,
            final_items: (1..=8).map(|i| choice(&[i], u64::from(i))).collect(),
            keystones: vec![],
            spells: vec![choice(&[4, 14], 20), choice(&[4, 32], 50)],
        };
        let build = aram_build(&stats).unwrap();
        assert_eq!(build.spells, Some([4, 32]));
        assert_eq!(build.items, [8, 7, 6, 5, 4, 3]);
        stats.final_items.clear();
        stats.spells.clear();
        assert_eq!(aram_build(&stats), None);
    }
}
