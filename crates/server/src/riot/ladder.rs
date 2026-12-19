//! league-v4 apex lists and account lookup by puuid, for the ladder.
//!
//! Routes (platform host): `GET /lol/league/v4/{challenger|grandmaster|master}leagues/by-queue/{queue}`
//! with `queue` = `RANKED_SOLO_5x5` | `RANKED_FLEX_SR`; answer `LeagueListDTO`
//! (`tier`, `name`, `queue`, `entries[]` of `LeagueItemDTO`: `puuid`,
//! `leaguePoints`, `wins`, `losses`, `rank`, ...). Names: account-v1
//! `GET /riot/account/v1/accounts/by-puuid/{puuid}` (regional host).
//! Source: the community OpenAPI schema derived from Riot's specs
//! (mingweisamuel/riotapi-schema): `league-v4.LeagueItemDTO` holds both
//! `puuid` and the deprecated `summonerId`. Entries without a `puuid` are
//! skipped.

use std::future::Future;

use hpl_shared::{LadderQueue, Tier};
use serde::Deserialize;

use super::client::{Account, RiotClient, RiotError};

/// One player of an apex list (`LeagueItemDTO`, what the ladder keeps).
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LeagueItem {
    #[serde(default)]
    pub puuid: Option<String>,
    #[serde(default)]
    pub league_points: u32,
    #[serde(default)]
    pub wins: u32,
    #[serde(default)]
    pub losses: u32,
}

/// `LeagueListDTO`.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq, Default)]
pub struct LeagueList {
    #[serde(default)]
    pub entries: Vec<LeagueItem>,
}

pub trait LadderApi: Send + Sync {
    /// `tier` must be Challenger, Grandmaster or Master.
    fn apex_list(
        &self,
        tier: Tier,
        queue: LadderQueue,
    ) -> impl Future<Output = Result<LeagueList, RiotError>> + Send;
    fn account_by_puuid(
        &self,
        puuid: &str,
    ) -> impl Future<Output = Result<Account, RiotError>> + Send;
}

/// Path segment of the apex list of `tier`.
fn list_segment(tier: Tier) -> Option<&'static str> {
    match tier {
        Tier::Challenger => Some("challengerleagues"),
        Tier::Grandmaster => Some("grandmasterleagues"),
        Tier::Master => Some("masterleagues"),
        _ => None,
    }
}

impl LadderApi for RiotClient {
    async fn apex_list(&self, tier: Tier, queue: LadderQueue) -> Result<LeagueList, RiotError> {
        let Some(segment) = list_segment(tier) else {
            // Not an apex tier: nothing to ask Riot.
            return Ok(LeagueList::default());
        };
        let url = Self::url(
            &self.platform_base,
            &[
                "lol",
                "league",
                "v4",
                segment,
                "by-queue",
                queue.riot_name(),
            ],
        );
        self.get(&url).await
    }

    async fn account_by_puuid(&self, puuid: &str) -> Result<Account, RiotError> {
        let url = Self::url(
            &self.regional_base,
            &["riot", "account", "v1", "accounts", "by-puuid", puuid],
        );
        self.get(&url).await
    }
}
