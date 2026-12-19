//! The local player's Riot ID, from the official LCU endpoint
//! `GET /lol-summoner/v1/current-summoner`, or from the « Mon Riot ID » setting.

use crate::client::LcuClient;
use hpl_shared::{AccountOrigin, LinkedAccount, MyRiotId, RiotId, RiotIdSource};
use serde_json::Value;

pub const CURRENT_SUMMONER_PATH: &str = "/lol-summoner/v1/current-summoner";

/// `gameName` + `tagLine` of a `current-summoner` body; `None` when either
/// is missing or empty.
pub fn riot_id_of(body: &Value) -> Option<RiotId> {
    let field = |k: &str| {
        body[k]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    };
    Some(RiotId {
        game_name: field("gameName")?,
        tag_line: field("tagLine")?,
    })
}

/// The linked account described by a `current-summoner` body (Riot ID, puuid,
/// icon, level); `None` without a Riot ID. `now_ms` is its last use.
pub fn account_of(body: &Value, now_ms: u64) -> Option<LinkedAccount> {
    let riot_id = riot_id_of(body)?;
    let number = |k: &str| {
        body[k]
            .as_u64()
            .map_or(0, |n| n.min(u32::MAX as u64) as u32)
    };
    Some(LinkedAccount {
        riot_id,
        puuid: body["puuid"].as_str().unwrap_or_default().to_string(),
        region: String::new(),
        profile_icon_id: number("profileIconId"),
        summoner_level: number("summonerLevel"),
        last_used_ms: now_ms,
        origin: AccountOrigin::Client,
    })
}

async fn fetch_current_body(client: &LcuClient) -> Option<Value> {
    match client.get::<Value>(CURRENT_SUMMONER_PATH).await {
        Ok(body) => Some(body),
        Err(e) => {
            tracing::debug!("joueur courant indisponible : {e}");
            None
        }
    }
}

/// Riot ID of the player logged into the client; `None` when it does not answer.
pub async fn fetch_current_riot_id(client: &LcuClient) -> Option<RiotId> {
    riot_id_of(&fetch_current_body(client).await?)
}

/// Account of the player logged into the client; `None` when it does not answer.
pub async fn fetch_current_account(client: &LcuClient, now_ms: u64) -> Option<LinkedAccount> {
    account_of(&fetch_current_body(client).await?, now_ms)
}

/// The client's answer first, else the setting (when it parses as `Nom#TAG`).
pub fn resolve_my_riot_id(from_client: Option<RiotId>, setting: &str) -> Option<MyRiotId> {
    match from_client {
        Some(riot_id) => Some(MyRiotId {
            riot_id,
            source: RiotIdSource::Client,
        }),
        None => RiotId::parse(setting).map(|riot_id| MyRiotId {
            riot_id,
            source: RiotIdSource::Settings,
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_game_name_and_tag_line() {
        let v = json!({"gameName": "Le Héros", "tagLine": "EUW", "summonerLevel": 300});
        assert_eq!(
            riot_id_of(&v),
            Some(RiotId {
                game_name: "Le Héros".into(),
                tag_line: "EUW".into()
            })
        );
        assert_eq!(riot_id_of(&json!({"gameName": "x", "tagLine": ""})), None);
        assert_eq!(riot_id_of(&json!({"displayName": "Ancien"})), None);
    }

    #[test]
    fn account_carries_puuid_icon_and_level() {
        let v = json!({"gameName": "Le Héros", "tagLine": "EUW", "puuid": "pp",
            "profileIconId": 29, "summonerLevel": 300});
        let a = account_of(&v, 5).unwrap();
        assert_eq!(a.puuid, "pp");
        assert_eq!(
            (a.profile_icon_id, a.summoner_level, a.last_used_ms),
            (29, 300, 5)
        );
        assert_eq!(a.origin, AccountOrigin::Client);
        assert!(account_of(&json!({"displayName": "Ancien"}), 5).is_none());
        let bare = account_of(&json!({"gameName": "abc", "tagLine": "EUW"}), 5).unwrap();
        assert_eq!((bare.puuid.as_str(), bare.summoner_level), ("", 0));
    }

    #[test]
    fn client_wins_over_setting() {
        let me = RiotId {
            game_name: "Client".into(),
            tag_line: "EUW".into(),
        };
        let r = resolve_my_riot_id(Some(me.clone()), "Reglage#EUW").unwrap();
        assert_eq!((r.riot_id, r.source), (me, RiotIdSource::Client));
        let r = resolve_my_riot_id(None, "Reglage#EUW").unwrap();
        assert_eq!(r.riot_id.game_name, "Reglage");
        assert_eq!(r.source, RiotIdSource::Settings);
        assert_eq!(resolve_my_riot_id(None, ""), None);
        assert_eq!(resolve_my_riot_id(None, "pas un riot id"), None);
    }
}
