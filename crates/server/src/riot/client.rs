use std::future::Future;
use std::sync::Arc;
use std::time::Duration;

use reqwest::StatusCode;
use serde::de::DeserializeOwned;
use serde::Deserialize;

use super::rate_limiter::RateLimiter;
use crate::config::Config;

#[derive(thiserror::Error, Debug)]
pub enum RiotError {
    #[error("http {status}")]
    Http {
        status: u16,
        retry_after: Option<Duration>,
    },
    #[error(transparent)]
    Net(#[from] reqwest::Error),
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
pub struct LeagueEntry {
    pub puuid: String,
    pub tier: String,
    pub rank: String,
}

pub trait RiotApi: Send + Sync {
    fn league_entries(
        &self,
        tier: &str,
        division: &str,
        page: u32,
    ) -> impl Future<Output = Result<Vec<LeagueEntry>, RiotError>> + Send;
    fn match_ids(
        &self,
        puuid: &str,
        start_time_sec: i64,
    ) -> impl Future<Output = Result<Vec<String>, RiotError>> + Send;
    fn get_match(
        &self,
        id: &str,
    ) -> impl Future<Output = Result<serde_json::Value, RiotError>> + Send;
    fn timeline(
        &self,
        id: &str,
    ) -> impl Future<Output = Result<serde_json::Value, RiotError>> + Send;
}

/// Extra attempts after a 503.
const MAX_RETRIES: u32 = 2;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// Pause applied on a 429 that carries no usable `Retry-After`.
const DEFAULT_RATE_LIMIT_PAUSE: Duration = Duration::from_secs(10);

pub struct RiotClient {
    http: reqwest::Client,
    limiter: Arc<RateLimiter>,
    key: String,
    platform_base: String,
    regional_base: String,
    backoff: Duration,
}

impl RiotClient {
    pub fn new(cfg: &Config, limiter: Arc<RateLimiter>) -> Self {
        RiotClient {
            // Building only fails if the TLS backend cannot initialise; the plain
            // client is a last-resort fallback so `new` stays infallible.
            http: reqwest::Client::builder()
                .timeout(REQUEST_TIMEOUT)
                .connect_timeout(CONNECT_TIMEOUT)
                .build()
                .unwrap_or_default(),
            limiter,
            key: cfg.riot_api_key.clone(),
            platform_base: format!("https://{}.api.riotgames.com", cfg.platform),
            regional_base: format!("https://{}.api.riotgames.com", cfg.regional),
            backoff: Duration::from_secs(1),
        }
    }

    /// Overrides the base URLs (tests point both at a mock server).
    pub fn with_bases(mut self, platform_base: String, regional_base: String) -> Self {
        self.platform_base = platform_base;
        self.regional_base = regional_base;
        self
    }

    /// Base delay for 503 retries; the n-th retry waits `base * n`.
    pub fn with_backoff(mut self, base: Duration) -> Self {
        self.backoff = base;
        self
    }

    async fn get<T: DeserializeOwned>(&self, url: &str) -> Result<T, RiotError> {
        let mut attempt = 0u32;
        loop {
            self.limiter.acquire().await;
            let resp = self
                .http
                .get(url)
                .header("X-Riot-Token", &self.key)
                .send()
                .await?;
            let status = resp.status();
            if status.is_success() {
                return Ok(resp.json::<T>().await?);
            }
            if status == StatusCode::SERVICE_UNAVAILABLE && attempt < MAX_RETRIES {
                attempt += 1;
                tokio::time::sleep(self.backoff * attempt).await;
                continue;
            }
            let mut retry_after = resp
                .headers()
                .get(reqwest::header::RETRY_AFTER)
                .and_then(|v| v.to_str().ok())
                .and_then(|s| s.trim().parse::<u64>().ok())
                .map(Duration::from_secs);
            if status == StatusCode::TOO_MANY_REQUESTS {
                let d = *retry_after.get_or_insert(DEFAULT_RATE_LIMIT_PAUSE);
                self.limiter.pause_for(d);
            }
            return Err(RiotError::Http {
                status: status.as_u16(),
                retry_after,
            });
        }
    }
}

impl RiotApi for RiotClient {
    async fn league_entries(
        &self,
        tier: &str,
        division: &str,
        page: u32,
    ) -> Result<Vec<LeagueEntry>, RiotError> {
        let url = format!(
            "{}/lol/league-exp/v4/entries/RANKED_SOLO_5x5/{tier}/{division}?page={page}",
            self.platform_base
        );
        self.get(&url).await
    }

    async fn match_ids(&self, puuid: &str, start_time_sec: i64) -> Result<Vec<String>, RiotError> {
        let url = format!(
            "{}/lol/match/v5/matches/by-puuid/{puuid}/ids?queue=420&type=ranked&startTime={start_time_sec}&count=20",
            self.regional_base
        );
        self.get(&url).await
    }

    async fn get_match(&self, id: &str) -> Result<serde_json::Value, RiotError> {
        let url = format!("{}/lol/match/v5/matches/{id}", self.regional_base);
        self.get(&url).await
    }

    async fn timeline(&self, id: &str) -> Result<serde_json::Value, RiotError> {
        let url = format!("{}/lol/match/v5/matches/{id}/timeline", self.regional_base);
        self.get(&url).await
    }
}
