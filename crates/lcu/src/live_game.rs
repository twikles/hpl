//! The running game, read from the Live Client Data API that the game itself
//! serves on this PC (`https://127.0.0.1:2999/liveclientdata/`). Only the
//! targeted routes are asked: `gamestats` (mode, clock), `activeplayername`
//! and `playerlist`, from which only champions, teams and lanes are kept (no
//! name: hidden players stay hidden).

use hpl_shared::Role;
use serde_json::Value;
use std::time::Duration;

const DEFAULT_BASE: &str = "https://127.0.0.1:2999";
const TIMEOUT: Duration = Duration::from_secs(3);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LivePlayer {
    /// Data Dragon key (`MonkeyKing`).
    pub champion_key: String,
    pub position: String,
}

/// Where one of the ten players sits.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Seat {
    /// 100 or 200, as in the server's answer.
    pub team_id: u32,
    pub champion_key: String,
    /// `None` in games without assigned lanes (custom, practice tool).
    pub role: Option<Role>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LiveGame {
    pub me: LivePlayer,
    pub seats: Vec<Seat>,
}

/// Modes played on Summoner's Rift, the only ones the server has builds for.
const RIFT_MODES: [&str; 3] = ["CLASSIC", "PRACTICETOOL", "SWIFTPLAY"];

fn on_rift(stats: &Value) -> bool {
    RIFT_MODES.contains(&stats["gameMode"].as_str().unwrap_or_default())
}

/// From `game_character_displayname_MonkeyKing`.
fn champion_key(player: &Value) -> Option<String> {
    let raw = player["rawChampionName"].as_str()?;
    Some(raw.rsplit('_').next()?.to_string())
}

fn seat(player: &Value) -> Option<Seat> {
    Some(Seat {
        team_id: match player["team"].as_str()? {
            "ORDER" => 100,
            "CHAOS" => 200,
            _ => return None,
        },
        champion_key: champion_key(player)?,
        role: Role::from_team_position(player["position"].as_str().unwrap_or_default()),
    })
}

/// `None` while the game loads, off Summoner's Rift, or on an unexpected shape.
/// The three documents are those of `gamestats`, `activeplayername`,
/// `playerlist`.
pub fn parse_live_game(stats: &Value, name: &Value, players: &Value) -> Option<LiveGame> {
    if !on_rift(stats) {
        return None;
    }
    let my_name = name.as_str().filter(|s| !s.is_empty())?;
    let players = players.as_array()?;
    let mine = players
        .iter()
        .find(|p| p["riotId"].as_str() == Some(my_name))
        .or_else(|| {
            // Without a tag, the game name decides, if a single player has it.
            if my_name.contains('#') {
                return None;
            }
            let mut same = players
                .iter()
                .filter(|p| p["riotIdGameName"].as_str() == Some(my_name));
            same.next().filter(|_| same.next().is_none())
        })?;
    Some(LiveGame {
        me: LivePlayer {
            champion_key: champion_key(mine)?,
            position: mine["position"].as_str().unwrap_or_default().to_string(),
        },
        seats: players.iter().filter_map(seat).collect(),
    })
}

/// One line of the scoreboard; the champion still by its Data Dragon key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BoardRow {
    pub team_id: u32,
    pub champion_key: String,
    pub level: u32,
    pub kills: u32,
    pub deaths: u32,
    pub assists: u32,
    pub cs: u32,
    pub items: Vec<u32>,
}

/// The scoreboard of `playerlist`: what the game itself shows, without names.
pub fn parse_board(players: &Value) -> Vec<BoardRow> {
    let number = |v: &Value| v.as_u64().and_then(|n| u32::try_from(n).ok()).unwrap_or(0);
    let row = |p: &Value| {
        let seat = seat(p)?;
        let mut items = vec![0; 7];
        for item in p["items"].as_array().into_iter().flatten() {
            if let Some(slot) = items.get_mut(number(&item["slot"]) as usize) {
                *slot = number(&item["itemID"]);
            }
        }
        let scores = &p["scores"];
        Some(BoardRow {
            team_id: seat.team_id,
            champion_key: seat.champion_key,
            level: number(&p["level"]),
            kills: number(&scores["kills"]),
            deaths: number(&scores["deaths"]),
            assists: number(&scores["assists"]),
            cs: number(&scores["creepScore"]),
            items,
        })
    };
    players
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(row)
        .collect()
}

/// Seconds of game time from `/liveclientdata/gamestats`.
pub fn parse_game_time(doc: &Value) -> Option<f64> {
    doc["gameTime"].as_f64()
}

#[derive(Clone)]
pub struct LiveGameClient {
    http: reqwest::Client,
    base: String,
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
        Ok(Self {
            http,
            base: DEFAULT_BASE.to_string(),
        })
    }

    /// `None` when no game answers.
    pub async fn read(&self) -> Option<LiveGame> {
        let stats = self.get("gamestats").await?;
        // Off the Rift, nothing else is asked.
        if !on_rift(&stats) {
            return None;
        }
        let name = self.get("activeplayername").await?;
        let players = self.get("playerlist").await?;
        parse_live_game(&stats, &name, &players)
    }

    /// The scoreboard; empty when no game answers.
    pub async fn board(&self) -> Vec<BoardRow> {
        match self.get("playerlist").await {
            Some(players) => parse_board(&players),
            None => Vec::new(),
        }
    }

    /// Seconds of game time; `None` when no game answers.
    pub async fn game_time(&self) -> Option<f64> {
        parse_game_time(&self.get("gamestats").await?)
    }

    async fn get(&self, route: &str) -> Option<Value> {
        let url = format!("{}/liveclientdata/{route}", self.base);
        let resp = self.http.get(url).send().await.ok()?;
        resp.error_for_status().ok()?.json().await.ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn docs(mode: &str) -> [Value; 3] {
        let p = |name: &str, champ: &str, team: &str| {
            json!({"riotId": name, "team": team, "position": "MIDDLE",
                "rawChampionName": format!("game_character_displayname_{champ}")})
        };
        [
            json!({"gameMode": mode, "gameTime": 12.5}),
            json!("Moi#EUW"),
            json!([
                p("A#1", "Lux", "ORDER"),
                p("Moi#EUW", "MonkeyKing", "ORDER"),
                p("B#2", "Ahri", "CHAOS")
            ]),
        ]
    }

    fn parse(mode: &str) -> Option<LiveGame> {
        let [stats, name, players] = docs(mode);
        parse_live_game(&stats, &name, &players)
    }

    #[test]
    fn a_name_without_tag_is_matched_on_the_game_name() {
        let [stats, _, mut players] = docs("CLASSIC");
        players[1]["riotIdGameName"] = json!("Moi");
        let found = parse_live_game(&stats, &json!("Moi"), &players).unwrap();
        assert_eq!(found.me.champion_key, "MonkeyKing");
        // Two players of that name, or another tag: nobody.
        assert_eq!(parse_live_game(&stats, &json!("Moi#KR1"), &players), None);
        players[0]["riotIdGameName"] = json!("Moi");
        assert_eq!(parse_live_game(&stats, &json!("Moi"), &players), None);
    }

    #[test]
    fn the_scoreboard_keeps_figures_and_items_but_no_name() {
        let [_, _, mut players] = docs("CLASSIC");
        players[1]["level"] = json!(9);
        players[1]["scores"] = json!({"kills": 3, "deaths": 1, "assists": 4, "creepScore": 80});
        players[1]["items"] = json!([{"slot": 0, "itemID": 1055}, {"slot": 6, "itemID": 3340}, {"slot": 9, "itemID": 1}]);
        let board = parse_board(&players);
        assert_eq!(board.len(), 3);
        assert_eq!(board[1].items, vec![1055, 0, 0, 0, 0, 0, 3340]);
        assert_eq!((board[1].level, board[1].kills, board[1].cs), (9, 3, 80));
        assert!(!format!("{board:?}").contains("Moi"));
    }

    #[test]
    fn keeps_champions_teams_and_lanes_but_no_name() {
        let g = parse("CLASSIC").unwrap();
        assert_eq!(
            (g.me.champion_key.as_str(), g.me.position.as_str()),
            ("MonkeyKing", "MIDDLE")
        );
        assert_eq!(g.seats.len(), 3);
        assert_eq!(
            g.seats[2],
            Seat {
                team_id: 200,
                champion_key: "Ahri".into(),
                role: Some(Role::Mid)
            }
        );
        assert!(!format!("{g:?}").contains("Moi"));
    }

    /// The server's builds are Summoner's Rift builds.
    #[test]
    fn only_summoners_rift_games_are_read() {
        for mode in ["CLASSIC", "PRACTICETOOL", "SWIFTPLAY"] {
            assert!(parse(mode).is_some(), "{mode}");
        }
        for mode in ["ARAM", "CHERRY", "URF", "TFT", ""] {
            assert!(parse(mode).is_none(), "{mode}");
        }
    }

    #[test]
    fn nothing_for_tft_or_an_unknown_shape() {
        assert_eq!(parse("TFT"), None);
        let none = json!({});
        assert_eq!(parse_live_game(&none, &none, &none), None);
    }

    #[test]
    fn reads_the_game_clock() {
        assert_eq!(parse_game_time(&json!({"gameTime": 12.5})), Some(12.5));
        assert_eq!(parse_game_time(&json!({"errorCode": "x"})), None);
    }

    /// Only the targeted routes are asked.
    #[tokio::test]
    async fn reads_the_three_targeted_routes() {
        let server = wiremock::MockServer::start().await;
        let [stats, name, players] = docs("CLASSIC");
        for (route, body) in [
            ("gamestats", stats),
            ("activeplayername", name),
            ("playerlist", players),
        ] {
            wiremock::Mock::given(wiremock::matchers::path(format!("/liveclientdata/{route}")))
                .respond_with(wiremock::ResponseTemplate::new(200).set_body_json(body))
                .expect(1)
                .mount(&server)
                .await;
        }
        let client = LiveGameClient {
            base: server.uri(),
            ..LiveGameClient::new().unwrap()
        };
        assert_eq!(client.read().await, parse("CLASSIC"));
    }
}
