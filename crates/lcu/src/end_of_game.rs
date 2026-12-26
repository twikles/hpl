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
//! Every field is therefore optional and read on its own, and an absent figure
//! stays absent (never turned into zero).
//!
//! LP: the ranked standing is read at champion select and game start, then
//! again after the game until the client has applied it (see `ranked.rs`).

use crate::client::LcuClient;
use crate::credentials::discover_credentials;
use crate::ranked::{lp_change, ranked_queue, standing, Standing, RANKED_STATS_PATH};
use hpl_shared::{AppState, GameflowPhase, LpChange, Recap};
use serde_json::Value;
use std::future::Future;
use std::time::Duration;
use tokio::sync::watch;

pub const EOG_STATS_PATH: &str = "/lol-end-of-game/v1/eog-stats-block";
/// The block may lag behind the phase change: bounded number of reads.
const EOG_ATTEMPTS: u32 = 5;
const EOG_RETRY: Duration = Duration::from_secs(2);
/// The client applies the LP some seconds after the game: bounded wait.
const LP_ATTEMPTS: u32 = 10;
const LP_RETRY: Duration = Duration::from_secs(3);

/// A non-negative integer, whether the client sends `1835`, `1835.0` or
/// `"1835"`. Anything else (`-1`, `null`, a fraction) is absent.
fn number(v: &Value) -> Option<u64> {
    if let Some(n) = v.as_u64() {
        return Some(n);
    }
    let f = match v {
        Value::String(s) => {
            let s = s.trim();
            if let Ok(n) = s.parse::<u64>() {
                return Some(n);
            }
            s.parse::<f64>().ok()?
        }
        _ => v.as_f64()?,
    };
    (f >= 0.0 && f.fract() == 0.0 && f < u64::MAX as f64).then_some(f as u64)
}

fn small(v: &Value) -> Option<u32> {
    u32::try_from(number(v)?).ok()
}

fn list(v: &Value) -> &[Value] {
    v.as_array().map_or(&[], Vec::as_slice)
}

/// The local player: `localPlayer`, else the flagged entry of `teams`, else
/// the entry with the block's own `summonerId`.
fn local_player(body: &Value) -> Option<&Value> {
    let players = || {
        list(&body["teams"])
            .iter()
            .flat_map(|t| list(&t["players"]))
    };
    Some(&body["localPlayer"])
        .filter(|p| p["stats"].is_object())
        .or_else(|| players().find(|p| p["isLocalPlayer"] == true))
        .or_else(|| {
            let me = number(&body["summonerId"]).filter(|id| *id != 0)?;
            players().find(|p| number(&p["summonerId"]) == Some(me))
        })
}

/// TFT queues (1090 normal, 1100 ranked, 1130, 1160…): the end-of-game block
/// is a Summoner's Rift one, TFT has no recap.
fn is_tft(queue_id: u32) -> bool {
    matches!(queue_id, 1090..=1199 | 1210 | 1220)
}

/// Custom games (queue 0 or 31xx) and the practice tool.
fn is_custom(body: &Value, queue_id: Option<u32>) -> bool {
    let kind = body["gameType"].as_str().unwrap_or_default();
    matches!(queue_id, Some(0 | 3100..=3199))
        || kind.starts_with("CUSTOM")
        || kind.starts_with("PRACTICE")
        || body["gameMode"] == "PRACTICETOOL"
}

/// Recap of an `eog-stats-block` body, read field by field: one odd value never
/// loses the others. `None` without a game id or a local player.
pub fn parse_recap(body: &Value, queue_id: Option<u32>) -> Option<Recap> {
    let game_id = number(&body["gameId"]).filter(|id| *id != 0)?;
    let me = local_player(body)?;
    // A counter the block leaves out stays unknown, even though the client may
    // omit zeroes: that cannot be checked without a captured payload.
    let stat = |key: &str| small(&me["stats"][key]);
    let remake = body["gameEndedInEarlySurrender"] == true;
    let teams = list(&body["teams"]);
    let team_won = teams
        .iter()
        .find(|t| t["isPlayerTeam"] == true)
        .and_then(|t| t["isWinningTeam"].as_bool());
    let flagged_win = || match (stat("WIN"), stat("LOSE")) {
        (Some(1), _) => Some(true),
        (_, Some(1)) => Some(false),
        _ => None,
    };
    let mut win = team_won.or_else(flagged_win);
    // Arena has places, not a losing side: only a first place is certain.
    let arena =
        matches!(queue_id, Some(1700 | 1710)) || body["gameMode"] == "CHERRY" || teams.len() > 2;
    if remake || (arena && win != Some(true)) {
        win = None;
    }
    let cs = match (stat("MINIONS_KILLED"), stat("NEUTRAL_MINIONS_KILLED")) {
        (None, None) => None,
        (a, b) => Some(a.unwrap_or(0).saturating_add(b.unwrap_or(0))),
    };
    let text = |key: &str| me[key].as_str().unwrap_or_default().to_string();
    Some(Recap {
        game_id,
        queue_id,
        win,
        remake,
        custom: is_custom(body, queue_id),
        duration_s: small(&body["gameLength"]).filter(|s| *s > 0),
        champion_id: small(&me["championId"]).filter(|id| *id != 0),
        game_name: text("riotIdGameName"),
        tag_line: text("riotIdTagLine"),
        kills: stat("CHAMPIONS_KILLED"),
        deaths: stat("NUM_DEATHS"),
        assists: stat("ASSISTS"),
        cs,
        gold: stat("GOLD_EARNED"),
        damage: stat("TOTAL_DAMAGE_DEALT_TO_CHAMPIONS"),
        vision_score: stat("VISION_SCORE"),
        level: stat("LEVEL"),
        items: list(&me["items"])
            .iter()
            .filter_map(small)
            .filter(|id| *id != 0)
            .collect(),
        lp: None,
    })
}

/// What the recap task reads from the client (the real LCU, or a fake).
pub trait RecapSource: Send + Sync {
    /// Body of the stats block; `None` while the client does not serve it.
    fn eog_block(&self) -> impl Future<Output = Option<Value>> + Send;
    /// Body of `current-ranked-stats`.
    fn ranked_stats(&self) -> impl Future<Output = Option<Value>> + Send;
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

    async fn ranked_stats(&self) -> Option<Value> {
        lcu_get(RANKED_STATS_PATH).await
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

/// Standing before the current game, and the queue it belongs to.
type Before = (u32, Standing);

async fn read_standing<S: RecapSource>(source: &S, queue_id: Option<u32>) -> Option<Before> {
    let id = queue_id?;
    let queue = ranked_queue(id)?;
    let body = source.ranked_stats().await?;
    Some((id, standing(&body, queue)?))
}

/// Reads the standing until the rank or the LP move. The client may count the
/// win or loss before that, so a counted game with unmoved LP (a real 0, at the
/// bottom of a tier) is only believed once the whole wait is over. `None` when
/// nothing changes, or when a new game starts meanwhile: better no figure than
/// a wrong « 0 ».
async fn read_lp<S: RecapSource>(
    source: &S,
    (queue_id, before): &Before,
    state: &watch::Receiver<AppState>,
) -> Option<LpChange> {
    let queue = ranked_queue(*queue_id)?;
    let mut last = None;
    for attempt in 0..LP_ATTEMPTS {
        if attempt > 0 {
            tokio::time::sleep(LP_RETRY).await;
        }
        if matches!(
            state.borrow().phase,
            GameflowPhase::ChampSelect | GameflowPhase::InProgress
        ) {
            return None;
        }
        let after = source.ranked_stats().await;
        match after.and_then(|body| standing(&body, queue)) {
            Some(after) if after.rank != before.rank => return lp_change(before, &after),
            Some(after) => last = Some(after),
            None => {}
        }
    }
    lp_change(before, &last.filter(|after| after != before)?)
}

/// Follows the gameflow: entering `EndOfGame` publishes the recap on `out`
/// (then again once the LP are known); the next champion select or game clears
/// it. Returns when `state` closes.
pub async fn run_recap<S: RecapSource>(
    mut state: watch::Receiver<AppState>,
    source: S,
    out: watch::Sender<Option<Recap>>,
) {
    let mut previous = GameflowPhase::Idle;
    let mut before: Option<Before> = None;
    loop {
        let (phase, queue_id) = {
            let s = state.borrow_and_update();
            (s.phase.clone(), s.queue_id)
        };
        if phase != previous {
            match phase {
                GameflowPhase::ChampSelect => {
                    out.send_if_modified(|r| r.take().is_some());
                    before = read_standing(&source, queue_id).await;
                }
                GameflowPhase::InProgress => {
                    out.send_if_modified(|r| r.take().is_some());
                    // A failed read keeps the champion select one.
                    if let Some(read) = read_standing(&source, queue_id).await {
                        before = Some(read);
                    }
                }
                GameflowPhase::EndOfGame if !queue_id.is_some_and(is_tft) => {
                    // The queue may be unreadable at the end: the snapshot is of
                    // this game (dropped on the way back to the lobby).
                    let before = before
                        .take()
                        .filter(|(id, _)| queue_id.is_none_or(|q| q == *id));
                    let queue_id = queue_id.or(before.as_ref().map(|(id, _)| *id));
                    if let Some(mut recap) = read_recap(&source, queue_id).await {
                        out.send_replace(Some(recap.clone()));
                        if let Some(before) = before.filter(|_| !recap.remake) {
                            recap.lp = read_lp(&source, &before, &state).await;
                            if recap.lp.is_some() {
                                out.send_replace(Some(recap));
                            }
                        }
                    }
                }
                // Back out of a game (dodge included): the snapshot is stale.
                GameflowPhase::Idle | GameflowPhase::Lobby | GameflowPhase::Matchmaking => {
                    before = None;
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
                custom: false,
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
                lp: None,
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
        /// Ranked bodies in order; the last one keeps answering.
        ranked: Arc<Mutex<VecDeque<Option<Value>>>>,
        ranked_reads: Arc<Mutex<u32>>,
    }

    impl RecapSource for Fake {
        async fn eog_block(&self) -> Option<Value> {
            *self.reads.lock().unwrap() += 1;
            self.blocks.lock().unwrap().pop_front().flatten()
        }

        async fn ranked_stats(&self) -> Option<Value> {
            *self.ranked_reads.lock().unwrap() += 1;
            let mut queued = self.ranked.lock().unwrap();
            if queued.len() > 1 {
                queued.pop_front().flatten()
            } else {
                queued.front().cloned().flatten()
            }
        }
    }

    fn app_state(phase: GameflowPhase) -> AppState {
        AppState {
            lcu: hpl_shared::LcuState::Connected,
            phase,
            queue_id: Some(420),
            selection: None,
            role: None,
            opponent: None,
            stats: None,
            stats_error: None,
            loading: false,
            last_import: None,
            labels: None,
            patch: None,
            bracket: hpl_shared::Bracket::Gold,
            bracket_max: None,
            stats_cached: false,
            draft: None,
            build_choice: Default::default(),
            off_rift: None,
            imported_build: None,
            lanes: Default::default(),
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

    #[test]
    fn each_odd_value_is_read_or_dropped_on_its_own() {
        let mut b = block();
        b["gameId"] = json!("7000000001");
        b["gameLength"] = json!(1835.0);
        b["localPlayer"]["championId"] = json!(-1);
        b["localPlayer"]["items"] = json!([3157, null, "3020", -5, 1.5]);
        b["localPlayer"]["riotIdTagLine"] = json!(12);
        b["localPlayer"]["stats"]["GOLD_EARNED"] = json!("13250");
        b["localPlayer"]["stats"]["VISION_SCORE"] = json!(null);
        let r = parse_recap(&b, None).unwrap();
        assert_eq!(r.game_id, 7_000_000_001);
        assert_eq!(r.duration_s, Some(1835));
        assert_eq!(r.champion_id, None);
        assert_eq!(r.items, [3157, 3020]);
        assert_eq!(
            (r.gold, r.vision_score, r.kills),
            (Some(13250), None, Some(8))
        );
        assert_eq!((r.game_name.as_str(), r.tag_line.as_str()), ("Lavande", ""));
        let by_text = json!({"gameId": 5, "summonerId": "42", "teams": [null, {"players": [
            null, {"summonerId": 42.0, "championId": 3}
        ]}]});
        assert_eq!(parse_recap(&by_text, None).unwrap().champion_id, Some(3));
    }

    #[test]
    fn arena_never_claims_a_defeat() {
        let mut lost = block();
        lost["teams"][1]["isWinningTeam"] = json!(false);
        assert_eq!(parse_recap(&lost, Some(420)).unwrap().win, Some(false));
        for queue in [1700, 1710] {
            assert_eq!(parse_recap(&lost, Some(queue)).unwrap().win, None);
            assert_eq!(parse_recap(&block(), Some(queue)).unwrap().win, Some(true));
        }
        let mut by_mode = lost.clone();
        by_mode["gameMode"] = json!("CHERRY");
        assert_eq!(parse_recap(&by_mode, None).unwrap().win, None);
        let mut many = lost;
        many["teams"].as_array_mut().unwrap().push(json!({}));
        assert_eq!(parse_recap(&many, None).unwrap().win, None);
    }

    #[test]
    fn custom_and_practice_games_are_flagged() {
        let custom = |body: &Value, queue| parse_recap(body, queue).unwrap().custom;
        assert!(!custom(&block(), Some(420)));
        assert!(!custom(&block(), None));
        assert!(custom(&block(), Some(0)));
        assert!(custom(&block(), Some(3140)));
        for (key, value) in [
            ("gameType", "CUSTOM_GAME"),
            ("gameType", "PRACTICE_GAME"),
            ("gameMode", "PRACTICETOOL"),
        ] {
            let mut b = block();
            b[key] = json!(value);
            assert!(custom(&b, None), "{value}");
        }
    }

    fn ranked(lp: u32, wins: u32) -> Option<Value> {
        Some(json!({"queueMap": {"RANKED_SOLO_5x5": {
            "tier": "GOLD", "division": "II", "leaguePoints": lp, "wins": wins, "losses": 9
        }}}))
    }

    /// Plays champ select, game and end of game with these ranked answers.
    async fn play(
        fake: &Fake,
        answers: Vec<Option<Value>>,
    ) -> (watch::Sender<AppState>, watch::Receiver<Option<Recap>>) {
        fake.blocks.lock().unwrap().push_back(Some(block()));
        fake.ranked.lock().unwrap().extend(answers);
        let (state, out) = start(fake.clone());
        for phase in [
            GameflowPhase::ChampSelect,
            GameflowPhase::InProgress,
            GameflowPhase::Other("WaitingForStats".into()),
            GameflowPhase::EndOfGame,
        ] {
            state.send_replace(app_state(phase));
            wait().await;
        }
        (state, out)
    }

    fn lp(out: &watch::Receiver<Option<Recap>>) -> Option<LpChange> {
        out.borrow().as_ref().expect("recap").lp.clone()
    }

    #[tokio::test(start_paused = true)]
    async fn lp_of_the_game_wait_for_the_client_to_apply_it() {
        let fake = Fake::default();
        // Champ select, game start, then a stale answer before the new one.
        let answers = vec![
            ranked(45, 10),
            ranked(45, 10),
            ranked(45, 10),
            ranked(63, 11),
        ];
        let (_state, out) = play(&fake, answers).await;
        let change = lp(&out).unwrap();
        assert_eq!(
            (change.before.lp, change.after.lp, change.delta),
            (45, 63, 18)
        );
        assert_eq!(*fake.ranked_reads.lock().unwrap(), 4);
    }

    #[tokio::test(start_paused = true)]
    async fn wins_applied_before_the_lp_are_not_taken_for_a_zero() {
        let fake = Fake::default();
        // The client counts the win two reads before it moves the LP.
        let answers = vec![
            ranked(45, 10),
            ranked(45, 10),
            ranked(45, 11),
            ranked(45, 11),
            ranked(63, 11),
        ];
        let (_state, out) = play(&fake, answers).await;
        assert_eq!(lp(&out).unwrap().delta, 18);
    }

    #[tokio::test(start_paused = true)]
    async fn a_counted_game_whose_lp_never_move_is_a_zero_once_the_wait_is_over() {
        let fake = Fake::default();
        let answers = vec![ranked(0, 10), ranked(0, 10), ranked(0, 11)];
        let (_state, out) = play(&fake, answers).await;
        assert_eq!(lp(&out).unwrap().delta, 0);
        assert_eq!(*fake.ranked_reads.lock().unwrap(), 2 + LP_ATTEMPTS);
    }

    #[tokio::test(start_paused = true)]
    async fn a_standing_that_never_moves_gives_no_figure() {
        let fake = Fake::default();
        let (_state, out) = play(&fake, vec![ranked(45, 10)]).await;
        assert_eq!(lp(&out), None);
        assert_eq!(*fake.ranked_reads.lock().unwrap(), 2 + LP_ATTEMPTS);
    }

    #[tokio::test(start_paused = true)]
    async fn a_failed_read_at_game_start_keeps_the_champ_select_one() {
        let fake = Fake::default();
        let (_state, out) = play(&fake, vec![ranked(45, 10), None, ranked(30, 10)]).await;
        assert_eq!(lp(&out).unwrap().delta, -15);
    }

    #[tokio::test(start_paused = true)]
    async fn leaving_to_the_lobby_drops_the_snapshot() {
        let fake = Fake::default();
        fake.blocks.lock().unwrap().push_back(Some(block()));
        fake.ranked
            .lock()
            .unwrap()
            .extend([ranked(45, 10), ranked(63, 11)]);
        let (state, out) = start(fake.clone());
        for phase in [
            GameflowPhase::ChampSelect,
            GameflowPhase::Lobby,
            GameflowPhase::EndOfGame,
        ] {
            state.send_replace(app_state(phase));
            wait().await;
        }
        assert_eq!(lp(&out), None);
        assert_eq!(*fake.ranked_reads.lock().unwrap(), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn unranked_queues_never_read_the_rank_and_other_queues_never_mix() {
        for (start_queue, end_queue, reads) in [(450, 450, 0), (420, 440, 1)] {
            let fake = Fake::default();
            fake.blocks.lock().unwrap().push_back(Some(block()));
            fake.ranked
                .lock()
                .unwrap()
                .extend([ranked(45, 10), ranked(63, 11)]);
            let (state, out) = start(fake.clone());
            for (phase, queue) in [
                (GameflowPhase::InProgress, start_queue),
                (GameflowPhase::EndOfGame, end_queue),
            ] {
                state.send_replace(AppState {
                    queue_id: Some(queue),
                    ..app_state(phase)
                });
                wait().await;
            }
            assert_eq!(lp(&out), None);
            assert_eq!(*fake.ranked_reads.lock().unwrap(), reads);
        }
    }

    #[tokio::test(start_paused = true)]
    async fn an_unknown_queue_at_the_end_is_the_one_of_the_game_start() {
        let fake = Fake::default();
        fake.blocks.lock().unwrap().push_back(Some(block()));
        fake.ranked
            .lock()
            .unwrap()
            .extend([ranked(45, 10), ranked(63, 11)]);
        let (state, out) = start(fake.clone());
        // The gameflow session could not be read at the end of the game.
        for (phase, queue_id) in [
            (GameflowPhase::InProgress, Some(420)),
            (GameflowPhase::EndOfGame, None),
        ] {
            state.send_replace(AppState {
                queue_id,
                ..app_state(phase)
            });
            wait().await;
        }
        assert_eq!(lp(&out).unwrap().delta, 18);
        assert_eq!(out.borrow().as_ref().unwrap().queue_id, Some(420));
    }

    #[tokio::test(start_paused = true)]
    async fn tft_is_never_read() {
        for queue in [1090, 1100, 1160, 1220] {
            let fake = Fake::default();
            fake.blocks.lock().unwrap().push_back(Some(block()));
            let (state, out) = start(fake.clone());
            state.send_replace(AppState {
                queue_id: Some(queue),
                ..app_state(GameflowPhase::EndOfGame)
            });
            wait().await;
            assert!(out.borrow().is_none());
            assert_eq!(*fake.reads.lock().unwrap(), 0);
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_new_game_during_the_lp_wait_stops_it() {
        let fake = Fake::default();
        fake.blocks.lock().unwrap().push_back(Some(block()));
        fake.ranked.lock().unwrap().push_back(ranked(45, 10));
        let (state, out) = start(fake.clone());
        state.send_replace(app_state(GameflowPhase::InProgress));
        wait().await;
        state.send_replace(app_state(GameflowPhase::EndOfGame));
        tokio::time::sleep(LP_RETRY / 2).await;
        state.send_replace(app_state(GameflowPhase::ChampSelect));
        wait().await;
        assert!(out.borrow().is_none());
        // Game start, first LP read, then the new champ select: no more polling.
        assert_eq!(*fake.ranked_reads.lock().unwrap(), 3);
    }

    #[tokio::test(start_paused = true)]
    async fn a_remake_reads_no_lp() {
        let fake = Fake::default();
        let mut remake = block();
        remake["gameEndedInEarlySurrender"] = json!(true);
        fake.blocks.lock().unwrap().push_back(Some(remake));
        fake.ranked
            .lock()
            .unwrap()
            .extend([ranked(45, 10), ranked(63, 11)]);
        let (state, out) = start(fake.clone());
        for phase in [GameflowPhase::InProgress, GameflowPhase::EndOfGame] {
            state.send_replace(app_state(phase));
            wait().await;
        }
        assert_eq!(lp(&out), None);
        assert_eq!(*fake.ranked_reads.lock().unwrap(), 1);
    }
}
