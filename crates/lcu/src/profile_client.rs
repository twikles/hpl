//! HTTP client for the hpl-server's player routes: `GET /v1/profile/{nom}/{tag}`,
//! `/v1/history/{puuid}` and `/v1/lp/{puuid}`. Same address and access key as
//! the stats ([`StatsClient`](crate::StatsClient)), read on every request.

use crate::region;
use hpl_shared::{
    ChampionMastery, EarlyDeaths, HistoryPage, LpHistory, MatchRanks, MatchTimeline, MetPlayers,
    PlayerProfile, ProfileErrorKind, Region, RiotId, Settings, API_KEY_HEADER,
};
use serde::de::DeserializeOwned;
use std::sync::{Arc, RwLock};
use std::time::Duration;

use crate::etags::{decode, etag_of, Etags};
use crate::stats_client::normalize_server_url;
use reqwest::header::IF_NONE_MATCH;

/// A first profile needs ~14 Riot calls paced by the server's rate limiter.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(45);
// Serveur public derrière un relais : la connexion (TCP + TLS, plusieurs
// adresses essayées à tour de rôle) demande plus que sur un réseau local.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(12);

pub struct ProfileClient {
    http: reqwest::Client,
    settings: Arc<RwLock<Settings>>,
    etags: Etags,
}

#[derive(serde::Deserialize)]
struct ErrorBody {
    error: String,
}

/// Error kind for a non-success answer.
pub fn kind_for(status: u16, body: &str) -> ProfileErrorKind {
    let code = serde_json::from_str::<ErrorBody>(body)
        .map(|b| b.error)
        .unwrap_or_default();
    match (status, code.as_str()) {
        (401, _) => ProfileErrorKind::Unauthorized,
        (404, "not_found") => ProfileErrorKind::NotFound,
        (400, "bad_request") => ProfileErrorKind::InvalidRiotId,
        (429, "too_soon") => ProfileErrorKind::TooSoon,
        (429 | 503, "rate_limited") => ProfileErrorKind::RateLimited,
        (502, "riot_unavailable") => ProfileErrorKind::RiotUnavailable,
        // A bare 404 is a server older than the player routes.
        _ => ProfileErrorKind::Server,
    }
}

/// A timeout after the connection was made means the server is up but Riot
/// (or the rate limiter queue) is slow; only a failed connection is "unreachable".
pub(crate) fn transport_kind(e: &reqwest::Error) -> ProfileErrorKind {
    if e.is_timeout() && !e.is_connect() {
        ProfileErrorKind::Timeout
    } else {
        ProfileErrorKind::Unreachable
    }
}

impl ProfileClient {
    pub fn new(settings: Arc<RwLock<Settings>>) -> Self {
        Self::with_timeout(settings, REQUEST_TIMEOUT)
    }

    /// Same, with a custom total timeout (tests).
    pub fn with_timeout(settings: Arc<RwLock<Settings>>, timeout: Duration) -> Self {
        let http = reqwest::Client::builder()
            .redirect(crate::device::redirects())
            .timeout(timeout)
            .connect_timeout(CONNECT_TIMEOUT)
            .build()
            .unwrap_or_else(|e| {
                tracing::error!("failed to build profile http client: {e}");
                reqwest::Client::default()
            });
        Self {
            http,
            settings,
            etags: Etags::default(),
        }
    }

    /// `base` + path segments (percent-encoded) + query.
    fn url(&self, segments: &[&str], query: &str) -> Option<(reqwest::Url, String, Region)> {
        let (base, key, region) = {
            let s = self.settings.read().unwrap_or_else(|e| e.into_inner());
            (
                normalize_server_url(&s.server_url),
                s.access_key.clone(),
                s.region,
            )
        };
        let mut url = reqwest::Url::parse(&base).ok()?;
        url.path_segments_mut()
            .ok()?
            .pop_if_empty()
            .extend(segments);
        if !query.is_empty() {
            url.set_query(Some(query));
        }
        region::ask(&mut url, region);
        Some((url, key, region))
    }

    async fn get<T: DeserializeOwned>(
        &self,
        segments: &[&str],
        query: &str,
    ) -> Result<T, ProfileErrorKind> {
        let (url, key, region) = self
            .url(segments, query)
            .ok_or(ProfileErrorKind::Unreachable)?;
        let address = url.to_string();
        let kept = self.etags.get(&address);
        let identity = crate::device::headers(&url);
        let mut req = self.http.get(url).headers(identity);
        if !key.is_empty() {
            req = req.header(API_KEY_HEADER, key);
        }
        if let Some(kept) = &kept {
            req = req.header(IF_NONE_MATCH, &kept.tag);
        }
        let resp = req.send().await.map_err(|e| {
            tracing::debug!("profile request failed: {e}");
            transport_kind(&e)
        })?;
        let status = resp.status();
        if !region::honoured(region, status, resp.headers()) {
            return Err(ProfileErrorKind::Server);
        }
        if let (reqwest::StatusCode::NOT_MODIFIED, Some(kept)) = (status, &kept) {
            return decode(&kept.body);
        }
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            // This route has no 404 of its own: a server older than it.
            if status.as_u16() == 404 && matches!(segments, ["v1", "met", _]) {
                return Err(ProfileErrorKind::NotFound);
            }
            return Err(kind_for(status.as_u16(), &body));
        }
        let tag = etag_of(&resp);
        let body = resp.bytes().await.map_err(|e| {
            tracing::warn!("profile body could not be read: {e}");
            if e.is_timeout() {
                ProfileErrorKind::Timeout
            } else {
                ProfileErrorKind::Server
            }
        })?;
        let value = decode(&body)?;
        self.etags.put(&address, tag, &body);
        Ok(value)
    }

    pub async fn profile(&self, id: &RiotId) -> Result<PlayerProfile, ProfileErrorKind> {
        self.get(&["v1", "profile", &id.game_name, &id.tag_line], "")
            .await
    }

    /// The profile read again from Riot (`TooSoon` within a minute of the last
    /// reading). An older server answers its ordinary profile.
    pub async fn refresh_profile(&self, id: &RiotId) -> Result<PlayerProfile, ProfileErrorKind> {
        self.get(&["v1", "profile", &id.game_name, &id.tag_line], "refresh=1")
            .await
    }

    /// Champion mastery of a viewed player.
    pub async fn mastery(&self, puuid: &str) -> Result<Vec<ChampionMastery>, ProfileErrorKind> {
        self.get(&["v1", "mastery", puuid], "").await
    }

    pub async fn history(
        &self,
        puuid: &str,
        start: u32,
        count: u32,
        queue: Option<u32>,
    ) -> Result<HistoryPage, ProfileErrorKind> {
        self.history_expecting(puuid, start, count, queue, None)
            .await
    }

    /// History right after the game `expect`: the server does not answer from
    /// a cache that lacks it (bounded on its side).
    pub async fn history_expecting(
        &self,
        puuid: &str,
        start: u32,
        count: u32,
        queue: Option<u32>,
        expect: Option<u64>,
    ) -> Result<HistoryPage, ProfileErrorKind> {
        let queue = queue.map_or(String::new(), |q| format!("&queue={q}"));
        let expect = expect.map_or(String::new(), |g| format!("&expect={g}"));
        self.get(
            &["v1", "history", puuid],
            &format!("start={start}&count={count}{queue}{expect}"),
        )
        .await
    }

    pub async fn lp(&self, puuid: &str) -> Result<LpHistory, ProfileErrorKind> {
        self.get(&["v1", "lp", puuid], "").await
    }

    /// Which of `others` the stored games of `puuid` already hold;
    /// `NotFound` on an older server.
    pub async fn met(
        &self,
        puuid: &str,
        others: &[String],
    ) -> Result<MetPlayers, ProfileErrorKind> {
        let plain = |o: &String| {
            !o.is_empty()
                && o.chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        };
        if others.is_empty() || !others.iter().all(plain) {
            return Err(ProfileErrorKind::InvalidRiotId);
        }
        self.get(&["v1", "met", puuid], &format!("with={}", others.join(",")))
            .await
    }

    /// Kills and purchases of a finished game (one Riot call on the server the
    /// first time anyone opens it).
    pub async fn match_timeline(&self, match_id: &str) -> Result<MatchTimeline, ProfileErrorKind> {
        self.get(&["v1", "match", match_id, "timeline"], "").await
    }

    /// The player's deaths before ten minutes on those games; `NotFound` on an
    /// older server.
    pub async fn early_deaths(
        &self,
        puuid: &str,
        matches: &[String],
    ) -> Result<EarlyDeaths, ProfileErrorKind> {
        let query = format!("matches={}", matches.join(","));
        self.get(&["v1", "early-deaths", puuid], &query).await
    }

    /// Current rank of the players of that game; `partial` when some are missing.
    pub async fn match_ranks(&self, match_id: &str) -> Result<MatchRanks, ProfileErrorKind> {
        self.get(&["v1", "match", match_id, "ranks"], "").await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_refresh_asked_too_early_has_its_own_message() {
        let body = r#"{"error":"too_soon","message":"x"}"#;
        assert_eq!(kind_for(429, body), ProfileErrorKind::TooSoon);
    }

    #[test]
    fn error_kinds_from_status_and_code() {
        assert_eq!(kind_for(401, ""), ProfileErrorKind::Unauthorized);
        assert_eq!(
            kind_for(404, r#"{"error":"not_found","message":"x"}"#),
            ProfileErrorKind::NotFound
        );
        assert_eq!(kind_for(404, ""), ProfileErrorKind::Server);
        assert_eq!(
            kind_for(400, r#"{"error":"bad_request"}"#),
            ProfileErrorKind::InvalidRiotId
        );
        assert_eq!(
            kind_for(503, r#"{"error":"rate_limited"}"#),
            ProfileErrorKind::RateLimited
        );
        // The server's own limit on callers without a key.
        assert_eq!(
            kind_for(429, r#"{"error":"rate_limited"}"#),
            ProfileErrorKind::RateLimited
        );
        assert_eq!(
            kind_for(503, r#"{"error":"unavailable"}"#),
            ProfileErrorKind::Server
        );
        assert_eq!(kind_for(502, ""), ProfileErrorKind::Server);
        assert_eq!(
            kind_for(502, r#"{"error":"riot_unavailable"}"#),
            ProfileErrorKind::RiotUnavailable
        );
    }
}
