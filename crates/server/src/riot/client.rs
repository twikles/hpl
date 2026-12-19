use std::future::Future;
use std::sync::Arc;
use std::time::Duration;

use reqwest::StatusCode;
use serde::de::DeserializeOwned;
use serde::Deserialize;

use super::rate_limiter::{Priority, RateLimiter};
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

/// account-v1 `AccountDto`.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub puuid: String,
    pub game_name: Option<String>,
    pub tag_line: Option<String>,
}

/// summoner-v4 `SummonerDTO` (only what the profile shows).
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Summoner {
    pub profile_icon_id: u32,
    pub summoner_level: u32,
}

/// league-v4 `LeagueEntryDTO` of one queue.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RankedEntryDto {
    pub queue_type: String,
    pub tier: String,
    pub rank: String,
    pub league_points: u32,
    pub wins: u32,
    pub losses: u32,
}

/// champion-v3 `ChampionInfo`. Riot sends `freeChampionIds`,
/// `freeChampionIdsForNewPlayers` and `maxNewPlayerLevel`; the community
/// schema (riotapi-schema) names the two lists `sr` and `newplayer`, accepted too.
#[derive(Debug, Clone, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RotationDto {
    #[serde(default, alias = "sr")]
    pub free_champion_ids: Vec<u32>,
    #[serde(default, alias = "newplayer")]
    pub free_champion_ids_for_new_players: Vec<u32>,
    #[serde(default)]
    pub max_new_player_level: u32,
}

/// Riot endpoints behind the player profile and history.
pub trait PlayerApi: Send + Sync {
    fn account_by_riot_id(
        &self,
        game_name: &str,
        tag_line: &str,
    ) -> impl Future<Output = Result<Account, RiotError>> + Send;
    fn summoner_by_puuid(
        &self,
        puuid: &str,
    ) -> impl Future<Output = Result<Summoner, RiotError>> + Send;
    fn ranked_by_puuid(
        &self,
        puuid: &str,
    ) -> impl Future<Output = Result<Vec<RankedEntryDto>, RiotError>> + Send;
    /// Most recent match ids, newest first; of every queue unless `queue`
    /// (a match-v5 `queue` id such as 420) filters them on Riot's side.
    fn recent_match_ids(
        &self,
        puuid: &str,
        start: u32,
        count: u32,
        queue: Option<u32>,
    ) -> impl Future<Output = Result<Vec<String>, RiotError>> + Send;
    fn match_by_id(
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
    pub(super) platform_base: String,
    pub(super) regional_base: String,
    backoff: Duration,
    priority: Priority,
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
            priority: Priority::Background,
        }
    }

    /// Priority of this client's requests in the shared rate limiter
    /// (background by default: the crawler).
    pub fn with_priority(mut self, priority: Priority) -> Self {
        self.priority = priority;
        self
    }

    /// `base` followed by the given path segments, each percent-encoded
    /// (a Riot ID may hold spaces and accents).
    pub(super) fn url(base: &str, segments: &[&str]) -> String {
        match reqwest::Url::parse(base) {
            Ok(mut u) => {
                if let Ok(mut path) = u.path_segments_mut() {
                    path.pop_if_empty().extend(segments);
                }
                u.to_string()
            }
            Err(_) => format!("{base}/{}", segments.join("/")),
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

    pub(super) async fn get<T: DeserializeOwned>(&self, url: &str) -> Result<T, RiotError> {
        let mut attempt = 0u32;
        loop {
            self.limiter.acquire_as(self.priority).await;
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

impl RiotClient {
    /// champion-v3 free rotation (platform host, `GET
    /// /lol/platform/v3/champion-rotations`).
    pub async fn champion_rotation(&self) -> Result<RotationDto, RiotError> {
        let url = Self::url(
            &self.platform_base,
            &["lol", "platform", "v3", "champion-rotations"],
        );
        self.get(&url).await
    }
}

impl PlayerApi for RiotClient {
    async fn account_by_riot_id(
        &self,
        game_name: &str,
        tag_line: &str,
    ) -> Result<Account, RiotError> {
        let url = Self::url(
            &self.regional_base,
            &[
                "riot",
                "account",
                "v1",
                "accounts",
                "by-riot-id",
                game_name,
                tag_line,
            ],
        );
        self.get(&url).await
    }

    async fn summoner_by_puuid(&self, puuid: &str) -> Result<Summoner, RiotError> {
        let url = Self::url(
            &self.platform_base,
            &["lol", "summoner", "v4", "summoners", "by-puuid", puuid],
        );
        self.get(&url).await
    }

    async fn ranked_by_puuid(&self, puuid: &str) -> Result<Vec<RankedEntryDto>, RiotError> {
        let url = Self::url(
            &self.platform_base,
            &["lol", "league", "v4", "entries", "by-puuid", puuid],
        );
        self.get(&url).await
    }

    async fn recent_match_ids(
        &self,
        puuid: &str,
        start: u32,
        count: u32,
        queue: Option<u32>,
    ) -> Result<Vec<String>, RiotError> {
        let url = Self::url(
            &self.regional_base,
            &["lol", "match", "v5", "matches", "by-puuid", puuid, "ids"],
        );
        let queue = queue.map_or(String::new(), |q| format!("&queue={q}"));
        self.get(&format!("{url}?start={start}&count={count}{queue}"))
            .await
    }

    async fn match_by_id(&self, id: &str) -> Result<serde_json::Value, RiotError> {
        let url = Self::url(&self.regional_base, &["lol", "match", "v5", "matches", id]);
        self.get(&url).await
    }
}
