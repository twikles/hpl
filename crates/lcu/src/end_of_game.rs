//! End-of-game recap: parsing of the client's stats block, and the task that
//! reads it when the gameflow reaches `EndOfGame`.
//!
//! `GET /lol-end-of-game/v1/eog-stats-block`. Riot publishes no reference for
//! local endpoints; shapes come from community sources, not from a payload
//! captured on a live client:
//! - field names (`gameId`, `gameLength`, `teams[].isPlayerTeam`,
//!   `teams[].isWinningTeam`, `teams[].players[]`, `localPlayer`,
//!   `riotIdGameName`, `items`, `gameEndedInEarlySurrender`):
//!   <https://github.com/dysolix/hasagi-types> (`dist/lcu-types.d.ts`,
//!   `LolEndOfGameEndOfGameStats`, generated from the client's own schema);
//! - keys inside `stats` (typed `unknown` there: `CHAMPIONS_KILLED`,
//!   `NUM_DEATHS`, …) and `gameLength` in seconds (sample value 2673):
//!   <https://gist.github.com/xadamxk/8b3c795d98773d0879eb1b02742bee0e> (old).
//!
//! Every field is therefore optional, and an absent figure stays absent.

use crate::client::LcuClient;
use crate::credentials::discover_credentials;
use hpl_shared::{AppState, GameflowPhase, Recap};
use serde::Deserialize;
use serde_json::Value;
use std::collections::HashMap;
use std::future::Future;
use std::time::Duration;
use tokio::sync::watch;

pub const EOG_STATS_PATH: &str = "/lol-end-of-game/v1/eog-stats-block";
/// The block may lag behind the phase change: bounded number of reads.
const EOG_ATTEMPTS: u32 = 5;
const EOG_RETRY: Duration = Duration::from_secs(2);

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Block {
    game_id: Option<u64>,
    game_length: Option<u64>,
    game_ended_in_early_surrender: Option<bool>,
    summoner_id: Option<u64>,
    local_player: Option<Player>,
    teams: Option<Vec<Team>>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Team {
    is_player_team: Option<bool>,
    is_winning_team: Option<bool>,
    players: Option<Vec<Player>>,
}

#[derive(Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase", default)]
struct Player {
    is_local_player: Option<bool>,
    summoner_id: Option<u64>,
    champion_id: Option<u32>,
    riot_id_game_name: Option<String>,
    riot_id_tag_line: Option<String>,
    items: Option<Vec<u32>>,
    stats: Option<HashMap<String, Value>>,
}

/// The local player: `localPlayer`, else the flagged entry of `teams`, else
/// the entry with the block's own `summonerId`.
fn local_player(block: &Block) -> Option<Player> {
    let players = || {
        block
            .teams
            .iter()
            .flatten()
            .flat_map(|t| t.players.iter().flatten())
    };
    block
        .local_player
        .clone()
        .filter(|p| p.stats.is_some())
        .or_else(|| players().find(|p| p.is_local_player == Some(true)).cloned())
        .or_else(|| {
            let me = block.summoner_id.filter(|id| *id != 0)?;
            players().find(|p| p.summoner_id == Some(me)).cloned()
        })
}

/// Recap of an `eog-stats-block` body. `None` when it has no game id or no
/// local player (nothing worth showing).
pub fn parse_recap(body: &Value, queue_id: Option<u32>) -> Option<Recap> {
    let block = Block::deserialize(body).ok()?;
    let game_id = block.game_id.filter(|id| *id != 0)?;
    let me = local_player(&block)?;
    let stats = me.stats.unwrap_or_default();
    let stat = |key: &str| {
        let n = stats.get(key)?.as_f64()?;
        (n >= 0.0 && n <= f64::from(u32::MAX)).then_some(n as u32)
    };
    let remake = block.game_ended_in_early_surrender == Some(true);
    let team_won = block
        .teams
        .iter()
        .flatten()
        .find(|t| t.is_player_team == Some(true))
        .and_then(|t| t.is_winning_team);
    let flagged_win = || match (stat("WIN"), stat("LOSE")) {
        (Some(1), _) => Some(true),
        (_, Some(1)) => Some(false),
        _ => None,
    };
    let cs = match (stat("MINIONS_KILLED"), stat("NEUTRAL_MINIONS_KILLED")) {
        (None, None) => None,
        (a, b) => Some(a.unwrap_or(0).saturating_add(b.unwrap_or(0))),
    };
    Some(Recap {
        game_id,
        queue_id,
        win: if remake {
            None
        } else {
            team_won.or_else(flagged_win)
        },
        remake,
        duration_s: block
            .game_length
            .and_then(|s| u32::try_from(s).ok())
            .filter(|s| *s > 0),
        champion_id: me.champion_id.filter(|id| *id != 0),
        game_name: me.riot_id_game_name.unwrap_or_default(),
        tag_line: me.riot_id_tag_line.unwrap_or_default(),
        kills: stat("CHAMPIONS_KILLED"),
        deaths: stat("NUM_DEATHS"),
        assists: stat("ASSISTS"),
        cs,
        gold: stat("GOLD_EARNED"),
        damage: stat("TOTAL_DAMAGE_DEALT_TO_CHAMPIONS"),
        vision_score: stat("VISION_SCORE"),
        level: stat("LEVEL"),
        items: me
            .items
            .unwrap_or_default()
            .into_iter()
            .filter(|id| *id != 0)
            .collect(),
    })
}

/// What the recap task reads from the client (the real LCU, or a fake).
pub trait RecapSource: Send + Sync {
    /// Body of the stats block; `None` while the client does not serve it.
    fn eog_block(&self) -> impl Future<Output = Option<Value>> + Send;
}

/// The production source: finds the running client at each read.
pub struct LcuRecapSource;

async fn lcu_get(path: &str) -> Option<Value> {
    let client = LcuClient::new(&discover_credentials().await?);
    match client.get::<Value>(path).await {
        Ok(body) => Some(body),
        Err(e) => {
            tracing::debug!("{path} indisponible : {e}");
            None
        }
    }
}

impl RecapSource for LcuRecapSource {
    async fn eog_block(&self) -> Option<Value> {
        lcu_get(EOG_STATS_PATH).await
    }
}

async fn read_recap<S: RecapSource>(source: &S, queue_id: Option<u32>) -> Option<Recap> {
    for attempt in 0..EOG_ATTEMPTS {
        if attempt > 0 {
            tokio::time::sleep(EOG_RETRY).await;
        }
        let body = source.eog_block().await;
        if let Some(recap) = body.and_then(|b| parse_recap(&b, queue_id)) {
            return Some(recap);
        }
    }
    tracing::debug!("récap de fin de partie illisible après {EOG_ATTEMPTS} essais");
    None
}

/// Follows the gameflow: entering `EndOfGame` publishes the recap on `out`; the
/// next champion select or game clears it. Returns when `state` closes.
pub async fn run_recap<S: RecapSource>(
    mut state: watch::Receiver<AppState>,
    source: S,
    out: watch::Sender<Option<Recap>>,
) {
    let mut previous = GameflowPhase::Idle;
    loop {
        let (phase, queue_id) = {
            let s = state.borrow_and_update();
            (s.phase.clone(), s.queue_id)
        };
        if phase != previous {
            match phase {
                GameflowPhase::ChampSelect | GameflowPhase::InProgress => {
                    out.send_if_modified(|r| r.take().is_some());
                }
                GameflowPhase::EndOfGame => {
                    if let Some(recap) = read_recap(&source, queue_id).await {
                        out.send_replace(Some(recap));
                    }
                }
                _ => {}
            }
            previous = phase;
        }
        if state.changed().await.is_err() {
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::collections::VecDeque;
    use std::sync::{Arc, Mutex};

    fn player(local: bool) -> Value {
        json!({
            "isLocalPlayer": local, "championId": 99,
            "riotIdGameName": "Lavande", "riotIdTagLine": "EUW",
            "items": [3157, 0, 3020],
            "stats": {
                "CHAMPIONS_KILLED": 8, "NUM_DEATHS": 2, "ASSISTS": 11,
                "MINIONS_KILLED": 180, "NEUTRAL_MINIONS_KILLED": 12,
                "GOLD_EARNED": 13250, "TOTAL_DAMAGE_DEALT_TO_CHAMPIONS": 28100,
                "VISION_SCORE": 23, "LEVEL": 16, "WIN": 1
            }
        })
    }

    fn block() -> Value {
        json!({
            "gameId": 7000000001u64, "gameLength": 1835,
            "localPlayer": player(true),
            "teams": [
                {"isPlayerTeam": false, "isWinningTeam": false, "players": []},
                {"isPlayerTeam": true, "isWinningTeam": true, "players": [player(true)]}
            ]
        })
    }

    #[test]
    fn reads_every_figure_of_the_local_player() {
        let r = parse_recap(&block(), Some(420)).unwrap();
        assert_eq!(
            r,
            Recap {
                game_id: 7_000_000_001,
                queue_id: Some(420),
                win: Some(true),
                remake: false,
                duration_s: Some(1835),
                champion_id: Some(99),
                game_name: "Lavande".into(),
                tag_line: "EUW".into(),
                kills: Some(8),
                deaths: Some(2),
                assists: Some(11),
                cs: Some(192),
                gold: Some(13250),
                damage: Some(28100),
                vision_score: Some(23),
                level: Some(16),
                items: vec![3157, 3020],
            }
        );
    }

    #[test]
    fn the_team_flag_wins_over_the_stat_flag() {
        let mut b = block();
        b["teams"][1]["isWinningTeam"] = json!(false);
        assert_eq!(parse_recap(&b, None).unwrap().win, Some(false));
        // Without teams, the player's own WIN/LOSE answers.
        b["teams"] = json!(null);
        assert_eq!(parse_recap(&b, None).unwrap().win, Some(true));
        b["localPlayer"]["stats"] = json!({"LOSE": 1});
        assert_eq!(parse_recap(&b, None).unwrap().win, Some(false));
    }

    #[test]
    fn missing_fields_stay_absent_and_never_fail() {
        let r = parse_recap(
            &json!({"gameId": 5, "localPlayer": {"stats": {}, "items": null}}),
            None,
        )
        .unwrap();
        assert_eq!(
            r,
            Recap {
                game_id: 5,
                ..Recap::default()
            }
        );
        assert!(parse_recap(&json!({}), None).is_none());
        assert!(parse_recap(&json!({"gameId": 5}), None).is_none());
        assert!(parse_recap(&json!({"localPlayer": player(true)}), None).is_none());
        assert!(parse_recap(&json!("x"), None).is_none());
    }

    #[test]
    fn finds_the_local_player_in_the_teams() {
        let mut other = player(false);
        other["championId"] = json!(1);
        let flagged = json!({"gameId": 5, "teams": [{"players": [other, player(true)]}]});
        assert_eq!(parse_recap(&flagged, None).unwrap().champion_id, Some(99));
        let by_id = json!({"gameId": 5, "summonerId": 42, "teams": [{"players": [
            {"summonerId": 7, "championId": 1}, {"summonerId": 42, "championId": 3}
        ]}]});
        assert_eq!(parse_recap(&by_id, None).unwrap().champion_id, Some(3));
    }

    #[test]
    fn early_surrender_is_neither_a_win_nor_a_loss() {
        let mut b = block();
        b["gameEndedInEarlySurrender"] = json!(true);
        let r = parse_recap(&b, None).unwrap();
        assert!(r.remake);
        assert_eq!(r.win, None);
    }

    /// Answers the queued bodies in order, then `None`.
    #[derive(Clone, Default)]
    struct Fake {
        blocks: Arc<Mutex<VecDeque<Option<Value>>>>,
        reads: Arc<Mutex<u32>>,
    }

    impl RecapSource for Fake {
        async fn eog_block(&self) -> Option<Value> {
            *self.reads.lock().unwrap() += 1;
            self.blocks.lock().unwrap().pop_front().flatten()
        }
    }

    fn app_state(phase: GameflowPhase) -> AppState {
        AppState {
            lcu: hpl_shared::LcuState::Connected,
            phase,
            queue_id: Some(420),
            selection: None,
            role: None,
            stats: None,
            stats_error: None,
            loading: false,
            last_import: None,
            labels: None,
            patch: None,
            bracket: hpl_shared::Bracket::Gold,
            bracket_max: None,
        }
    }

    async fn wait() {
        tokio::time::sleep(Duration::from_secs(60)).await;
    }

    fn start(fake: Fake) -> (watch::Sender<AppState>, watch::Receiver<Option<Recap>>) {
        let (state_tx, state_rx) = watch::channel(app_state(GameflowPhase::Idle));
        let (out_tx, out_rx) = watch::channel(None);
        tokio::spawn(run_recap(state_rx, fake, out_tx));
        (state_tx, out_rx)
    }

    #[tokio::test(start_paused = true)]
    async fn end_of_game_publishes_and_the_next_game_clears() {
        let fake = Fake::default();
        // The first read is too early: the task retries.
        fake.blocks.lock().unwrap().extend([None, Some(block())]);
        let (state, out) = start(fake.clone());
        state.send_replace(app_state(GameflowPhase::EndOfGame));
        wait().await;
        assert_eq!(out.borrow().as_ref().unwrap().queue_id, Some(420));
        assert_eq!(*fake.reads.lock().unwrap(), 2);
        // Back to the lobby: the recap stays; same phase again: no new read.
        state.send_replace(app_state(GameflowPhase::Lobby));
        wait().await;
        assert!(out.borrow().is_some());
        state.send_replace(app_state(GameflowPhase::ChampSelect));
        wait().await;
        assert!(out.borrow().is_none());
        assert_eq!(*fake.reads.lock().unwrap(), 2);
    }

    #[tokio::test(start_paused = true)]
    async fn a_new_game_without_champ_select_also_clears_and_reads_are_bounded() {
        let fake = Fake::default();
        fake.blocks.lock().unwrap().push_back(Some(block()));
        let (state, out) = start(fake.clone());
        state.send_replace(app_state(GameflowPhase::EndOfGame));
        wait().await;
        state.send_replace(app_state(GameflowPhase::InProgress));
        wait().await;
        assert!(out.borrow().is_none());
        state.send_replace(app_state(GameflowPhase::EndOfGame));
        wait().await;
        state.send_replace(app_state(GameflowPhase::EndOfGame));
        wait().await;
        assert!(out.borrow().is_none());
        assert_eq!(*fake.reads.lock().unwrap(), 1 + EOG_ATTEMPTS);
    }
}
