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
    /// Without its URL, which holds a Riot ID or a puuid (see [`From`]).
    #[error(transparent)]
    Net(reqwest::Error),
}

impl From<reqwest::Error> for RiotError {
    fn from(e: reqwest::Error) -> Self {
        RiotError::Net(e.without_url())
    }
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
    /// Recent game ids of one queue (ARAM or Flex).
    fn mode_match_ids(
        &self,
        puuid: &str,
        queue: u32,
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

/// Every champion mastery of one player, for a viewed profile.
pub trait MasteryListApi: Send + Sync {
    fn masteries(
        &self,
        puuid: &str,
    ) -> impl Future<Output = Result<Vec<hpl_shared::ChampionMastery>, RiotError>> + Send;
}

/// match-v5 timeline, asked when a finished game is opened.
pub trait TimelineApi: Send + Sync {
    fn match_timeline(
        &self,
        id: &str,
    ) -> impl Future<Output = Result<serde_json::Value, RiotError>> + Send;
}

/// Riot endpoints behind the season import.
pub trait SeasonApi: Send + Sync {
    /// Match ids of every queue started at or after `start_time_s` (epoch
    /// seconds), newest first, `count` (at most 100) from offset `start`.
    fn season_match_ids(
        &self,
        puuid: &str,
        start_time_s: i64,
        start: u32,
        count: u32,
    ) -> impl Future<Output = Result<Vec<String>, RiotError>> + Send;
    fn season_match(
        &self,
        id: &str,
    ) -> impl Future<Output = Result<serde_json::Value, RiotError>> + Send;
}

/// spectator-v5 `CurrentGameInfo` (only what HPL shows). Source: community
/// OpenAPI schema (mingweisamuel/riotapi-schema),
/// `GET /lol/spectator/v5/active-games/by-summoner/{encryptedPUUID}`.
#[derive(Debug, Clone, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct CurrentGameDto {
    pub game_id: u64,
    pub game_mode: String,
    pub map_id: u32,
    pub game_start_time: u64,
    /// Negative while the game is loading.
    pub game_length: i64,
    pub game_queue_config_id: u32,
    pub banned_champions: Vec<BannedChampionDto>,
    pub participants: Vec<CurrentParticipantDto>,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct BannedChampionDto {
    pub pick_turn: u32,
    /// `-1` for a skipped ban.
    pub champion_id: i64,
    pub team_id: u32,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct CurrentParticipantDto {
    pub champion_id: u32,
    pub perks: Option<PerksDto>,
    pub profile_icon_id: u32,
    pub bot: bool,
    pub team_id: u32,
    pub puuid: Option<String>,
    pub spell1_id: u32,
    pub spell2_id: u32,
    /// `Nom#TAG`.
    pub riot_id: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct PerksDto {
    pub perk_ids: Vec<u32>,
    pub perk_style: Option<u32>,
    pub perk_sub_style: Option<u32>,
}

/// champion-mastery-v4 `ChampionMasteryDto` (level and points only). Source:
/// `GET /lol/champion-mastery/v4/champion-masteries/by-puuid/{encryptedPUUID}/by-champion/{championId}`.
#[derive(Debug, Clone, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct MasteryDto {
    pub champion_level: u32,
    pub champion_points: u64,
}

/// Riot endpoints behind the live game screen.
pub trait LiveApi: Send + Sync {
    /// `Http { status: 404 }` when the player is not in a game.
    fn current_game(
        &self,
        puuid: &str,
    ) -> impl Future<Output = Result<CurrentGameDto, RiotError>> + Send;
    /// `Http { status: 404 }` when the player never played the champion.
    fn mastery_of(
        &self,
        puuid: &str,
        champion_id: u32,
    ) -> impl Future<Output = Result<MasteryDto, RiotError>> + Send;
    /// Ids of the ranked solo games started at or after `start_time_s` (epoch
    /// seconds), newest first, at most [`RANKED_IDS_MAX`].
    fn ranked_ids_since(
        &self,
        puuid: &str,
        start_time_s: i64,
    ) -> impl Future<Output = Result<Vec<String>, RiotError>> + Send;
}

/// Longest id list match-v5 returns in one call.
pub const RANKED_IDS_MAX: usize = 100;

/// Extra attempts after a 503.
const MAX_RETRIES: u32 = 2;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// Pause applied on a 429 that carries no usable `Retry-After`.
const DEFAULT_RATE_LIMIT_PAUSE: Duration = Duration::from_secs(10);

/// How long a keyless request waits for a Riot slot.
const GUEST_WAIT: Duration = Duration::from_secs(5);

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
            match crate::guest::current() {
                // A keyless request has its own budget and never queues
                // ahead of anyone: a free slot soon, or nothing.
                Some(g) => {
                    if !(g.riot.try_spend() && self.limiter.acquire_guest(GUEST_WAIT).await) {
                        return Err(RiotError::Http {
                            status: StatusCode::TOO_MANY_REQUESTS.as_u16(),
                            retry_after: None,
                        });
                    }
                }
                None => self.limiter.acquire_as(self.priority).await,
            }
            let resp = self
                .http
                .get(url)
                .header("X-Riot-Token", &self.key)
                .send()
                .await?;
            let status = resp.status();
            self.limiter.note_answer(status.as_u16());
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

impl TimelineApi for RiotClient {
    async fn match_timeline(&self, id: &str) -> Result<serde_json::Value, RiotError> {
        RiotApi::timeline(self, id).await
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

    async fn mode_match_ids(
        &self,
        puuid: &str,
        queue: u32,
        start_time_sec: i64,
    ) -> Result<Vec<String>, RiotError> {
        let url = format!(
            "{}/lol/match/v5/matches/by-puuid/{puuid}/ids?queue={queue}&startTime={start_time_sec}&count=20",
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

/// An entry of `champion-masteries/by-puuid/{puuid}` (other fields ignored).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MasteryEntry {
    champion_id: u32,
    champion_level: u32,
    champion_points: u64,
}

impl MasteryListApi for RiotClient {
    async fn masteries(&self, puuid: &str) -> Result<Vec<hpl_shared::ChampionMastery>, RiotError> {
        let url = Self::url(
            &self.platform_base,
            &[
                "lol",
                "champion-mastery",
                "v4",
                "champion-masteries",
                "by-puuid",
                puuid,
            ],
        );
        let all: Vec<MasteryEntry> = self.get(&url).await?;
        Ok(all
            .into_iter()
            .map(|m| hpl_shared::ChampionMastery {
                champion_id: m.champion_id,
                level: m.champion_level,
                points: m.champion_points,
            })
            .collect())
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

impl SeasonApi for RiotClient {
    async fn season_match_ids(
        &self,
        puuid: &str,
        start_time_s: i64,
        start: u32,
        count: u32,
    ) -> Result<Vec<String>, RiotError> {
        let url = Self::url(
            &self.regional_base,
            &["lol", "match", "v5", "matches", "by-puuid", puuid, "ids"],
        );
        self.get(&format!(
            "{url}?startTime={start_time_s}&start={start}&count={count}"
        ))
        .await
    }

    async fn season_match(&self, id: &str) -> Result<serde_json::Value, RiotError> {
        PlayerApi::match_by_id(self, id).await
    }
}

impl LiveApi for RiotClient {
    async fn current_game(&self, puuid: &str) -> Result<CurrentGameDto, RiotError> {
        let url = Self::url(
            &self.platform_base,
            &[
                "lol",
                "spectator",
                "v5",
                "active-games",
                "by-summoner",
                puuid,
            ],
        );
        self.get(&url).await
    }

    async fn ranked_ids_since(
        &self,
        puuid: &str,
        start_time_s: i64,
    ) -> Result<Vec<String>, RiotError> {
        let url = Self::url(
            &self.regional_base,
            &["lol", "match", "v5", "matches", "by-puuid", puuid, "ids"],
        );
        self.get(&format!(
            "{url}?startTime={start_time_s}&queue=420&start=0&count={RANKED_IDS_MAX}"
        ))
        .await
    }

    async fn mastery_of(&self, puuid: &str, champion_id: u32) -> Result<MasteryDto, RiotError> {
        let champion = champion_id.to_string();
        let url = Self::url(
            &self.platform_base,
            &[
                "lol",
                "champion-mastery",
                "v4",
                "champion-masteries",
                "by-puuid",
                puuid,
                "by-champion",
                &champion,
            ],
        );
        self.get(&url).await
    }
}
