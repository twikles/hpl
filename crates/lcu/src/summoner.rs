//! The local player's Riot ID, from the official LCU endpoint
//! `GET /lol-summoner/v1/current-summoner`, or from the « Mon Riot ID » setting.

use crate::client::LcuClient;
use hpl_shared::{MyRiotId, RiotId, RiotIdSource};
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

/// Riot ID of the player logged into the client; `None` when it does not answer.
pub async fn fetch_current_riot_id(client: &LcuClient) -> Option<RiotId> {
    match client.get::<Value>(CURRENT_SUMMONER_PATH).await {
        Ok(body) => riot_id_of(&body),
        Err(e) => {
            tracing::debug!("joueur courant indisponible : {e}");
            None
        }
    }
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
