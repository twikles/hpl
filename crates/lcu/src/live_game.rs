//! The running game, read from the Live Client Data API that the game itself
//! serves on this PC (`https://127.0.0.1:2999/liveclientdata/allgamedata`).
//! Only what the scoreboard shows is kept: champions, teams and items.

use hpl_shared::ObjectiveKind;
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

#[derive(Debug, Clone, PartialEq)]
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
    /// Effets du Nashor et de l'ancestral encore actifs.
    pub objectives: Vec<LiveObjective>,
    /// Who is dead right now.
    pub dead: Vec<Death>,
    pub time_s: f64,
}

/// A dead player: since when (last death event) and until when.
#[derive(Debug, Clone, PartialEq)]
pub struct Death {
    pub name: String,
    pub since_s: f64,
    pub until_s: f64,
}

/// An epic buff still running.
#[derive(Debug, Clone, PartialEq)]
pub struct LiveObjective {
    pub kind: ObjectiveKind,
    pub ally: bool,
    pub remaining_s: u32,
    pub taken_at_s: f64,
    pub team: Vec<Holder>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Holder {
    pub name: String,
    pub champion_key: String,
    /// Died after the kill.
    pub died_since: bool,
}

/// Durée des effets, en secondes de jeu.
const BARON_S: f64 = 180.0;
const ELDER_S: f64 = 150.0;

fn events(doc: &Value) -> &[Value] {
    doc["events"]["Events"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
}

/// Event lists name players as the player list does, with or without the tag.
fn is_named(p: &Value, name: &str) -> bool {
    ["riotId", "riotIdGameName", "summonerName"]
        .iter()
        .any(|k| p[*k].as_str() == Some(name))
}

fn player_name(p: &Value) -> String {
    ["riotId", "summonerName"]
        .iter()
        .find_map(|k| p[*k].as_str().filter(|s| !s.is_empty()))
        .unwrap_or_default()
        .to_string()
}

fn deaths_of<'a>(doc: &'a Value, p: &'a Value) -> impl Iterator<Item = f64> + 'a {
    events(doc)
        .iter()
        .filter(move |e| {
            e["EventName"] == "ChampionKill"
                && e["VictimName"].as_str().is_some_and(|v| is_named(p, v))
        })
        .filter_map(|e| e["EventTime"].as_f64())
}

fn dead_now(doc: &Value, players: &[Value], now: f64) -> Vec<Death> {
    players
        .iter()
        .filter(|p| p["isDead"].as_bool() == Some(true))
        .map(|p| Death {
            name: player_name(p),
            since_s: deaths_of(doc, p).fold(now, |_, t| t),
            until_s: now + p["respawnTimer"].as_f64().unwrap_or(0.0),
        })
        .collect()
}

/// Last kill of each epic buff still running, from the game's event list.
fn objectives(doc: &Value, players: &[Value], my_team: &str, now: f64) -> Vec<LiveObjective> {
    [
        (ObjectiveKind::Baron, BARON_S),
        (ObjectiveKind::Elder, ELDER_S),
    ]
    .into_iter()
    .filter_map(|(kind, lasts)| {
        let event = events(doc).iter().rev().find(|e| match kind {
            ObjectiveKind::Baron => e["EventName"] == "BaronKill",
            ObjectiveKind::Elder => e["EventName"] == "DragonKill" && e["DragonType"] == "Elder",
        })?;
        let taken = event["EventTime"].as_f64()?;
        let left = taken + lasts - now;
        let killer = event["KillerName"].as_str()?;
        let team = players.iter().find(|p| is_named(p, killer))?["team"].as_str()?;
        (left > 0.0).then(|| LiveObjective {
            kind,
            ally: team == my_team,
            remaining_s: left.min(lasts).ceil() as u32,
            taken_at_s: taken,
            team: players
                .iter()
                .filter(|p| p["team"].as_str() == Some(team))
                .filter_map(|p| {
                    let raw = p["rawChampionName"].as_str()?;
                    Some(Holder {
                        name: player_name(p),
                        champion_key: raw.rsplit('_').next()?.to_string(),
                        died_since: deaths_of(doc, p).any(|t| t > taken),
                    })
                })
                .collect(),
        })
    })
    .collect()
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
    let time_s = doc["gameData"]["gameTime"].as_f64().unwrap_or(0.0);
    Some(LiveGame {
        objectives: objectives(doc, players, my_team, time_s),
        dead: dead_now(doc, players, time_s),
        time_s,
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

    #[test]
    fn epic_buffs_name_the_team_and_the_time_left() {
        let mut d = doc("CLASSIC");
        d["gameData"]["gameTime"] = json!(1300.0);
        d["events"] = json!({"Events": [
            {"EventName": "BaronKill", "EventTime": 1200.0, "KillerName": "B#2"},
            {"EventName": "DragonKill", "DragonType": "Fire", "EventTime": 1290.0,
                "KillerName": "Moi#EUW"},
            {"EventName": "DragonKill", "DragonType": "Elder", "EventTime": 1250.0,
                "KillerName": "Moi#EUW"},
        ]});
        let found = parse_live_game(&d).unwrap().objectives;
        assert_eq!(
            found
                .iter()
                .map(|o| (o.kind, o.ally, o.remaining_s))
                .collect::<Vec<_>>(),
            [
                (ObjectiveKind::Baron, false, 80),
                (ObjectiveKind::Elder, true, 100)
            ]
        );
        assert!(found[0].team.iter().all(|h| !h.died_since));
        d["events"]["Events"]
            .as_array_mut()
            .unwrap()
            .push(json!({"EventName": "ChampionKill", "EventTime": 1280.0, "VictimName": "B#2"}));
        d["allPlayers"][2]["isDead"] = json!(true);
        d["allPlayers"][2]["respawnTimer"] = json!(30.0);
        let g = parse_live_game(&d).unwrap();
        assert!(g.objectives[0].team[0].died_since);
        assert_eq!((g.dead[0].since_s, g.dead[0].until_s), (1280.0, 1330.0));
        d["gameData"]["gameTime"] = json!(1500.0);
        assert!(parse_live_game(&d).unwrap().objectives.is_empty());
    }
}
