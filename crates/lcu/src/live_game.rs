//! The running game, read from the Live Client Data API that the game itself
//! serves on this PC (`https://127.0.0.1:2999/liveclientdata/allgamedata`).
//! Only what the scoreboard shows is kept: champions, teams and items.

use serde_json::Value;
use std::time::Duration;

const DEFAULT_BASE: &str = "https://127.0.0.1:2999";
const TIMEOUT: Duration = Duration::from_secs(3);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LivePlayer {
    /// Data Dragon key (`MonkeyKing`).
    pub champion_key: String,
    pub position: String,
    pub items: Vec<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LiveGame {
    pub me: LivePlayer,
    pub enemies: Vec<LivePlayer>,
    /// Mon équipe, moi compris.
    pub allies: Vec<LivePlayer>,
    /// Or non dépensé du joueur (seul le sien est donné par le jeu).
    pub my_gold: u32,
    pub my_level: u32,
    /// Points déjà placés en Q, W, E, R.
    pub my_ranks: [u32; 4],
}

/// Modes played on Summoner's Rift, the only ones the server has builds for.
const RIFT_MODES: [&str; 3] = ["CLASSIC", "PRACTICETOOL", "SWIFTPLAY"];

/// `None` while the game loads, off Summoner's Rift, or on an unexpected shape.
pub fn parse_live_game(doc: &Value) -> Option<LiveGame> {
    let mode = doc["gameData"]["gameMode"].as_str().unwrap_or_default();
    if !RIFT_MODES.contains(&mode) {
        return None;
    }
    let name = |v: &Value| {
        v["riotId"]
            .as_str()
            .or_else(|| v["summonerName"].as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    };
    let my_name = name(&doc["activePlayer"])?;
    let players = doc["allPlayers"].as_array()?;
    let mine = players
        .iter()
        .find(|p| name(p).as_deref() == Some(my_name.as_str()))?;
    let my_team = mine["team"].as_str()?;
    let player = |p: &Value| {
        // `game_character_displayname_MonkeyKing`.
        let raw = p["rawChampionName"].as_str()?;
        Some(LivePlayer {
            champion_key: raw.rsplit('_').next()?.to_string(),
            position: p["position"].as_str().unwrap_or_default().to_string(),
            items: p["items"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|i| u32::try_from(i["itemID"].as_u64()?).ok())
                .collect(),
        })
    };
    let active = &doc["activePlayer"];
    let number = |v: &Value| v.as_u64().and_then(|n| u32::try_from(n).ok()).unwrap_or(0);
    Some(LiveGame {
        my_level: number(&active["level"]),
        my_ranks: ["Q", "W", "E", "R"].map(|k| number(&active["abilities"][k]["abilityLevel"])),
        me: player(mine)?,
        enemies: players
            .iter()
            .filter(|p| p["team"].as_str().is_some_and(|t| t != my_team))
            .filter_map(player)
            .collect(),
        allies: players
            .iter()
            .filter(|p| p["team"].as_str() == Some(my_team))
            .filter_map(player)
            .collect(),
        my_gold: doc["activePlayer"]["currentGold"]
            .as_f64()
            .map_or(0, |g| g.max(0.0) as u32),
    })
}

/// Seconds of game time from `/liveclientdata/gamestats`.
pub fn parse_game_time(doc: &Value) -> Option<f64> {
    doc["gameTime"].as_f64()
}

#[derive(Clone)]
pub struct LiveGameClient {
    http: reqwest::Client,
}

impl LiveGameClient {
    pub fn new() -> Result<Self, reqwest::Error> {
        crate::tls::ensure_crypto_provider();
        // The game's certificate is self-signed by Riot; the address is fixed
        // to this PC.
        let http = reqwest::Client::builder()
            .danger_accept_invalid_certs(true)
            .no_proxy()
            .timeout(TIMEOUT)
            .build()?;
        Ok(Self { http })
    }

    /// `None` when no game answers.
    pub async fn read(&self) -> Option<LiveGame> {
        let url = format!("{DEFAULT_BASE}/liveclientdata/allgamedata");
        let resp = self.http.get(url).send().await.ok()?;
        let doc: Value = resp.error_for_status().ok()?.json().await.ok()?;
        parse_live_game(&doc)
    }

    /// Seconds of game time; `None` when no game answers.
    pub async fn game_time(&self) -> Option<f64> {
        let url = format!("{DEFAULT_BASE}/liveclientdata/gamestats");
        let resp = self.http.get(url).send().await.ok()?;
        let doc: Value = resp.error_for_status().ok()?.json().await.ok()?;
        parse_game_time(&doc)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn doc(mode: &str) -> Value {
        let p = |name: &str, champ: &str, team: &str| {
            json!({"riotId": name, "team": team, "position": "MIDDLE",
                "rawChampionName": format!("game_character_displayname_{champ}"),
                "items": [{"itemID": 1056}]})
        };
        json!({"gameData": {"gameMode": mode},
            "activePlayer": {"riotId": "Moi#EUW", "currentGold": 512.7,
                "level": 3, "abilities": {"Q": {"abilityLevel": 2}, "E": {"abilityLevel": 1}}},
            "allPlayers": [p("Moi#EUW", "Ahri", "ORDER"), p("A#1", "Lux", "ORDER"),
                p("B#2", "MonkeyKing", "CHAOS")]})
    }

    #[test]
    fn keeps_me_and_the_other_team() {
        let g = parse_live_game(&doc("CLASSIC")).unwrap();
        assert_eq!(g.me.champion_key, "Ahri");
        assert_eq!(g.me.items, [1056]);
        assert_eq!(g.enemies.len(), 1);
        assert_eq!((g.allies.len(), g.my_gold), (2, 512));
        assert_eq!((g.my_level, g.my_ranks), (3, [2, 0, 1, 0]));
        assert_eq!(g.enemies[0].champion_key, "MonkeyKing");
    }

    /// The server's builds are Summoner's Rift builds.
    #[test]
    fn only_summoners_rift_games_are_read() {
        for mode in ["CLASSIC", "PRACTICETOOL", "SWIFTPLAY"] {
            assert!(parse_live_game(&doc(mode)).is_some(), "{mode}");
        }
        for mode in ["ARAM", "CHERRY", "URF", "TFT", ""] {
            assert!(parse_live_game(&doc(mode)).is_none(), "{mode}");
        }
    }

    #[test]
    fn nothing_for_tft_or_an_unknown_shape() {
        assert_eq!(parse_live_game(&doc("TFT")), None);
        assert_eq!(parse_live_game(&json!({})), None);
    }

    #[test]
    fn reads_the_game_clock() {
        assert_eq!(parse_game_time(&json!({"gameTime": 12.5})), Some(12.5));
        assert_eq!(parse_game_time(&json!({"errorCode": "x"})), None);
    }
}
