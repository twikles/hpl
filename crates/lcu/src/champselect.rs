//! Pure derivation of the local player's selection from a champ-select session.

use hpl_shared::{Draft, DraftPick, Role, Selection};
use serde_json::Value;
use std::time::Duration;

/// How long an assigned champion (ARAM, one-for-all...) must stay unchanged
/// before it counts as locked: a reroll or a bench swap restarts the wait.
pub const ASSIGNED_STABLE: Duration = Duration::from_secs(2);

/// Champion the client assigned to the local player: `myTeam[me].championId`
/// set while the session holds no pick action of theirs (ARAM and other modes
/// without a pick turn). `None` in a draft, where a hover only sets
/// `championPickIntent` and the player owns a pick action.
///
/// Field names (`myTeam`, `actions`, `benchEnabled`, `allowRerolling`) come
/// from the community LCU schema; no real ARAM capture was available, so the
/// ARAM-shaped test sessions are plausible fixtures, not recorded payloads.
pub fn assigned_champion(session: &Value) -> Option<u32> {
    let cell = session.get("localPlayerCellId")?.as_i64()?;
    let me = session
        .get("myTeam")?
        .as_array()?
        .iter()
        .find(|p| p.get("cellId").and_then(Value::as_i64) == Some(cell))?;
    let champion = me
        .get("championId")
        .and_then(Value::as_u64)
        .and_then(|v| u32::try_from(v).ok())
        .filter(|&c| c != 0)?;
    let has_own_pick = session
        .get("actions")
        .and_then(Value::as_array)
        .is_some_and(|groups| {
            groups
                .iter()
                .filter_map(Value::as_array)
                .flatten()
                .any(|a| {
                    a.get("type").and_then(Value::as_str) == Some("pick")
                        && a.get("actorCellId").and_then(Value::as_i64) == Some(cell)
                })
        });
    (!has_own_pick).then_some(champion)
}

/// Champions banned by either team: `bans.myTeamBans` / `bans.theirTeamBans`
/// and the completed ban actions (names from the community LCU schema).
fn bans_of(session: &Value) -> Option<Vec<u32>> {
    let listed = ["myTeamBans", "theirTeamBans"]
        .into_iter()
        .filter_map(|side| session.get("bans")?.get(side)?.as_array())
        .flatten()
        .map(Value::as_u64);
    let acted = session
        .get("actions")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_array)
        .flatten()
        .filter(|a| {
            a.get("type").and_then(Value::as_str) == Some("ban")
                && a.get("completed").and_then(Value::as_bool) == Some(true)
        })
        .map(|a| a.get("championId").and_then(Value::as_u64));
    let mut bans = Vec::new();
    for id in listed.chain(acted).flatten() {
        // 0 : pas de ban ; -1 n'est pas un `u64`.
        if let Ok(id) = u32::try_from(id) {
            if id != 0 && !bans.contains(&id) {
                bans.push(id);
            }
        }
    }
    (!bans.is_empty()).then_some(bans)
}

/// Bans a side holds at most.
const SIDE_BANS: usize = 5;

/// `(mine, theirs)`, each in the client's order: the list of the side, then
/// its completed ban actions not listed yet. The side of an action is its
/// `actorCellId`, else `isAllyAction`; unknown, it is left out.
fn team_bans(session: &Value) -> (Option<Vec<u32>>, Option<Vec<u32>>) {
    let cells = |team: &str| -> Vec<i64> {
        session
            .get(team)
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|p| p.get("cellId").and_then(Value::as_i64))
            .collect()
    };
    let (mine, theirs) = (cells("myTeam"), cells("theirTeam"));
    let ally_action = |a: &Value| {
        let cell = a.get("actorCellId").and_then(Value::as_i64);
        match cell {
            Some(c) if mine.contains(&c) => Some(true),
            Some(c) if theirs.contains(&c) => Some(false),
            _ => a.get("isAllyAction").and_then(Value::as_bool),
        }
    };
    let side = |list: &str, ally: bool| {
        let listed = session
            .get("bans")
            .and_then(|b| b.get(list))
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(Value::as_u64);
        let acted = session
            .get("actions")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_array)
            .flatten()
            .filter(|a| {
                a.get("type").and_then(Value::as_str) == Some("ban")
                    && a.get("completed").and_then(Value::as_bool) == Some(true)
                    && ally_action(a) == Some(ally)
            })
            .map(|a| a.get("championId").and_then(Value::as_u64));
        let mut bans: Vec<u32> = Vec::new();
        for id in listed.chain(acted).flatten() {
            if let Ok(id) = u32::try_from(id) {
                if id != 0 && !bans.contains(&id) && bans.len() < SIDE_BANS {
                    bans.push(id);
                }
            }
        }
        (!bans.is_empty()).then_some(bans)
    };
    (side("myTeamBans", true), side("theirTeamBans", false))
}

/// An action of the local player is in progress (ban or pick).
fn my_turn(session: &Value, me: Option<i64>) -> Option<bool> {
    let me = me?;
    let active = session
        .get("actions")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_array)
        .flatten()
        .any(|a| {
            a.get("isInProgress").and_then(Value::as_bool) == Some(true)
                && a.get("actorCellId").and_then(Value::as_i64) == Some(me)
        });
    active.then_some(true)
}

/// Skin id the local player selected (`myTeam[me].selectedSkinId`, champion id
/// times 1000 plus the skin number), chromas included. `None` for the default
/// look, or for the skin of a champion that is not theirs (left over).
pub fn selected_skin(session: &Value) -> Option<u32> {
    let cell = session.get("localPlayerCellId")?.as_i64()?;
    let me = session
        .get("myTeam")?
        .as_array()?
        .iter()
        .find(|p| p.get("cellId").and_then(Value::as_i64) == Some(cell))?;
    let id = |field: &str| {
        me.get(field)
            .and_then(Value::as_u64)
            .and_then(|v| u32::try_from(v).ok())
            .filter(|v| *v != 0)
    };
    let champion = id("championId").or_else(|| id("championPickIntent"))?;
    id("selectedSkinId").filter(|s| s / 1000 == champion && s % 1000 != 0)
}

/// Both teams, the timer and nothing else: names and account ids of the
/// session are never read.
pub fn derive_draft(session: &Value) -> Draft {
    let me = session.get("localPlayerCellId").and_then(Value::as_i64);
    let pending: Vec<i64> = session
        .get("actions")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_array)
        .flatten()
        .filter(|a| {
            a.get("type").and_then(Value::as_str) == Some("pick")
                && a.get("completed").and_then(Value::as_bool) != Some(true)
        })
        .filter_map(|a| a.get("actorCellId").and_then(Value::as_i64))
        .collect();
    let team = |key: &str| -> Vec<DraftPick> {
        session
            .get(key)
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(|p| {
                let id = |field: &str| {
                    p.get(field)
                        .and_then(Value::as_u64)
                        .and_then(|v| u32::try_from(v).ok())
                        .unwrap_or(0)
                };
                let cell = p.get("cellId").and_then(Value::as_i64);
                let locked = id("championId");
                let champion_id = if locked != 0 {
                    locked
                } else {
                    id("championPickIntent")
                };
                DraftPick {
                    champion_id,
                    role: p
                        .get("assignedPosition")
                        .and_then(Value::as_str)
                        .and_then(Role::from_assigned_position),
                    me: cell.is_some() && cell == me,
                    hovering: champion_id != 0
                        && (locked == 0 || cell.is_some_and(|c| pending.contains(&c))),
                    familiarity: None,
                    tags: Vec::new(),
                }
            })
            .collect()
    };
    let timer = |field: &str| {
        session
            .get("timer")
            .and_then(|t| t.get(field))
            .and_then(Value::as_f64)
            .filter(|v| *v >= 0.0)
            .map(|v| v as u64)
    };
    let (ally_bans, enemy_bans) = team_bans(session);
    Draft {
        allies: team("myTeam"),
        enemies: team("theirTeam"),
        bans: bans_of(session),
        ally_bans,
        enemy_bans,
        my_turn: my_turn(session, me),
        // Set by the orchestrator, which knows the chromas.
        my_skin: None,
        phase: session
            .get("timer")
            .and_then(|t| t.get("phase"))
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        ends_at_ms: timer("internalNowInEpochMs")
            .zip(timer("adjustedTimeLeftInPhase"))
            .map(|(now, left)| now + left),
    }
}

/// Derives the local player's selection from a `/lol-champ-select/v1/session` payload.
pub fn derive_selection(session: &Value) -> Option<Selection> {
    let cell = session.get("localPlayerCellId")?.as_i64()?;
    let me = session
        .get("myTeam")?
        .as_array()?
        .iter()
        .find(|p| p.get("cellId").and_then(Value::as_i64) == Some(cell))?;
    let id_of = |key: &str| {
        me.get(key)
            .and_then(Value::as_u64)
            .and_then(|v| u32::try_from(v).ok())
            .unwrap_or(0)
    };
    let mut champion_id = id_of("championId");
    if champion_id == 0 {
        champion_id = id_of("championPickIntent");
    }
    if champion_id == 0 {
        return None;
    }
    let role = me
        .get("assignedPosition")
        .and_then(Value::as_str)
        .and_then(Role::from_assigned_position);
    let locked = session
        .get("actions")
        .and_then(Value::as_array)
        .is_some_and(|groups| {
            groups
                .iter()
                .filter_map(Value::as_array)
                .flatten()
                .any(|a| {
                    a.get("type").and_then(Value::as_str) == Some("pick")
                        && a.get("actorCellId").and_then(Value::as_i64) == Some(cell)
                        && a.get("completed").and_then(Value::as_bool) == Some(true)
                })
        });
    Some(Selection {
        game_id: session.get("gameId").and_then(Value::as_u64).unwrap_or(0),
        champion_id,
        role,
        locked,
    })
}

/// Ranked Solo/Duo: Riot forbids showing anything about allies there.
const SOLO_DUO: u32 = 420;

/// Whose mastery may be read, as (index in `myTeam`, puuid; `None` = me).
/// Allies only when the queue is known and not Solo/Duo, and never a player the
/// client hides.
pub fn readable_seats(session: &Value, queue_id: Option<u32>) -> Vec<(usize, Option<String>)> {
    let me = session.get("localPlayerCellId").and_then(Value::as_i64);
    let allies = queue_id.is_some_and(|q| q != SOLO_DUO);
    session
        .get("myTeam")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .enumerate()
        .filter_map(|(i, p)| {
            if me.is_some() && p.get("cellId").and_then(Value::as_i64) == me {
                return Some((i, None));
            }
            let hidden = p.get("nameVisibilityType").and_then(Value::as_str) == Some("HIDDEN");
            // It goes into a request path.
            let puuid = p.get("puuid").and_then(Value::as_str).filter(|id| {
                !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
            })?;
            (allies && !hidden).then(|| (i, Some(puuid.to_string())))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn allies_are_read_only_outside_solo_duo_and_never_when_hidden() {
        let session = json!({"localPlayerCellId": 1, "myTeam": [
            {"cellId": 0, "puuid": "ami-1"},
            {"cellId": 1, "puuid": "moi"},
            {"cellId": 2, "puuid": "cache", "nameVisibilityType": "HIDDEN"},
            {"cellId": 3, "puuid": "../x"},
            {"cellId": 4, "puuid": ""}
        ]});
        let me = [(1, None)];
        assert_eq!(readable_seats(&session, Some(420)), me);
        assert_eq!(readable_seats(&session, None), me);
        assert_eq!(
            readable_seats(&session, Some(440)),
            [(0, Some("ami-1".to_string())), (1, None)]
        );
    }

    fn session(champ: u32, intent: u32, pos: &str, completed: bool) -> Value {
        json!({
            "gameId": 77,
            "localPlayerCellId": 2,
            "myTeam": [
                {"cellId": 1, "championId": 99, "assignedPosition": "top"},
                {"cellId": 2, "championId": champ, "championPickIntent": intent, "assignedPosition": pos}
            ],
            "actions": [[
                {"type": "ban", "actorCellId": 2, "completed": true},
                {"type": "pick", "actorCellId": 1, "completed": true},
                {"type": "pick", "actorCellId": 2, "completed": completed}
            ]]
        })
    }

    fn aram_session(champ: u32) -> Value {
        json!({
            "gameId": 88,
            "localPlayerCellId": 2,
            "benchEnabled": true,
            "allowRerolling": true,
            "myTeam": [
                {"cellId": 1, "championId": 99, "assignedPosition": ""},
                {"cellId": 2, "championId": champ, "championPickIntent": 0, "assignedPosition": ""}
            ],
            "actions": []
        })
    }

    #[test]
    fn the_selected_skin_is_mine_and_of_my_champion() {
        let with = |champ: u32, intent: u32, skin: Value| {
            let mut v = session(champ, intent, "middle", false);
            v["myTeam"][0]["selectedSkinId"] = json!(99007);
            v["myTeam"][1]["selectedSkinId"] = skin;
            selected_skin(&v)
        };
        assert_eq!(with(103, 0, json!(103_014)), Some(103_014));
        assert_eq!(with(0, 103, json!(103_014)), Some(103_014), "hovered");
        assert_eq!(with(103, 0, json!(103_000)), None, "default look");
        assert_eq!(with(103, 0, json!(99_007)), None, "previous champion");
        for odd in [json!(0), json!(-1), json!("x"), Value::Null] {
            assert_eq!(with(103, 0, odd), None);
        }
        assert_eq!(selected_skin(&json!({})), None);
    }

    #[test]
    fn draft_lists_champions_and_positions_without_any_identity() {
        let v = json!({
            "localPlayerCellId": 1,
            "timer": {"phase": "FINALIZATION", "adjustedTimeLeftInPhase": 20000, "internalNowInEpochMs": 1000},
            "myTeam": [
                {"cellId": 0, "championId": 0, "championPickIntent": 99, "assignedPosition": "top",
                 "summonerId": 123, "puuid": "secret-puuid", "gameName": "Nom"},
                {"cellId": 1, "championId": 103, "assignedPosition": "middle"}
            ],
            "theirTeam": [{"cellId": 5, "championId": 238, "assignedPosition": "", "puuid": "autre"}]
        });
        let d = derive_draft(&v);
        assert_eq!(d.allies.len(), 2);
        assert_eq!(
            (
                d.allies[0].champion_id,
                d.allies[0].hovering,
                d.allies[0].role,
                d.allies[0].me
            ),
            (99, true, Some(Role::Top), false)
        );
        assert_eq!(
            (
                d.allies[1].champion_id,
                d.allies[1].hovering,
                d.allies[1].me
            ),
            (103, false, true)
        );
        assert_eq!((d.enemies[0].champion_id, d.enemies[0].role), (238, None));
        assert_eq!(d.phase, "FINALIZATION");
        assert_eq!(d.ends_at_ms, Some(21000));
        let text = serde_json::to_string(&d).unwrap();
        for secret in ["secret-puuid", "autre", "123", "Nom"] {
            assert!(!text.contains(secret), "{secret} leaked");
        }
    }

    #[test]
    fn draft_without_timer_or_teams_is_empty() {
        let d = derive_draft(&json!({}));
        assert_eq!(d, Draft::default());
    }

    #[test]
    fn aram_assigned_champion_is_detected_without_pick_action() {
        assert_eq!(assigned_champion(&aram_session(51)), Some(51));
        assert_eq!(assigned_champion(&aram_session(0)), None);
        // The generic derivation still sees the champion, as not locked.
        let s = derive_selection(&aram_session(51)).unwrap();
        assert_eq!((s.champion_id, s.locked), (51, false));
    }

    #[test]
    fn draft_is_never_an_assignment() {
        // Hover: intent only, own pick action pending.
        assert_eq!(assigned_champion(&session(0, 103, "middle", false)), None);
        // Even a championId shown mid-pick with an open own action is not.
        assert_eq!(assigned_champion(&session(103, 0, "middle", false)), None);
        assert_eq!(assigned_champion(&session(103, 0, "middle", true)), None);
        assert_eq!(assigned_champion(&json!({})), None);
    }

    #[test]
    fn hover_only_uses_intent_and_is_not_locked() {
        let s = derive_selection(&session(0, 103, "middle", false)).unwrap();
        assert_eq!(s.champion_id, 103);
        assert!(!s.locked);
        assert_eq!(s.role, Some(Role::Mid));
        assert_eq!(s.game_id, 77);
    }

    #[test]
    fn completed_pick_is_locked() {
        let s = derive_selection(&session(103, 0, "middle", true)).unwrap();
        assert_eq!(s.champion_id, 103);
        assert!(s.locked);
    }

    #[test]
    fn other_players_pick_and_own_ban_do_not_lock() {
        let mut v = session(103, 0, "middle", false);
        v["actions"][0][0]["completed"] = json!(true);
        assert!(!derive_selection(&v).unwrap().locked);
    }

    #[test]
    fn empty_position_has_no_role() {
        assert_eq!(
            derive_selection(&session(5, 0, "", false)).unwrap().role,
            None
        );
    }

    #[test]
    fn no_champion_and_no_intent_is_none() {
        assert!(derive_selection(&session(0, 0, "middle", false)).is_none());
    }

    #[test]
    fn missing_pieces_are_none_and_game_id_defaults_to_zero() {
        assert!(derive_selection(&json!({})).is_none());
        assert!(derive_selection(&json!({"localPlayerCellId": 9, "myTeam": []})).is_none());
        let v = json!({"localPlayerCellId": 0, "myTeam": [{"cellId": 0, "championId": 4}]});
        let s = derive_selection(&v).unwrap();
        assert_eq!(s.game_id, 0);
        assert!(!s.locked);
    }

    /// Field names from the community LCU schema (`bans.myTeamBans`,
    /// `bans.theirTeamBans`, actions of type `ban`); no real capture.
    #[test]
    fn the_bans_of_both_teams_are_read_once_each() {
        let session = json!({
            "bans": {"myTeamBans": [103, 0], "theirTeamBans": [238, -1], "numBans": 10},
            "actions": [[
                {"type": "ban", "actorCellId": 0, "championId": 103, "completed": true},
                {"type": "ban", "actorCellId": 5, "championId": 64, "completed": true},
                {"type": "ban", "actorCellId": 1, "championId": 11, "completed": false},
                {"type": "pick", "actorCellId": 1, "championId": 12, "completed": true}
            ]]
        });
        assert_eq!(derive_draft(&session).bans, Some(vec![103, 238, 64]));
        assert_eq!(derive_draft(&json!({})).bans, None);
    }

    #[test]
    fn my_turn_is_an_action_of_mine_in_progress() {
        let session = |cell: i64, active: bool| {
            json!({
                "localPlayerCellId": 1,
                "actions": [[{"type": "pick", "actorCellId": cell, "isInProgress": active}]]
            })
        };
        assert_eq!(derive_draft(&session(1, true)).my_turn, Some(true));
        assert_eq!(derive_draft(&session(1, false)).my_turn, None);
        assert_eq!(derive_draft(&session(2, true)).my_turn, None);
    }

    /// Field names from the community LCU schema; no real capture.
    #[test]
    fn bans_are_split_by_team_in_the_client_order() {
        let session = json!({
            "localPlayerCellId": 0,
            "myTeam": [{"cellId": 0}, {"cellId": 1}],
            "theirTeam": [{"cellId": 5}, {"cellId": 6}],
            "bans": {"myTeamBans": [103], "theirTeamBans": [238, -1], "numBans": 10},
            "actions": [[
                {"type": "ban", "actorCellId": 0, "championId": 103, "completed": true},
                {"type": "ban", "actorCellId": 6, "championId": 103, "completed": true},
                {"type": "ban", "actorCellId": 1, "championId": 64, "completed": true},
                {"type": "ban", "actorCellId": 5, "championId": 55, "completed": false},
                {"type": "ban", "actorCellId": 5, "championId": 0, "completed": true},
                {"type": "pick", "actorCellId": 1, "championId": 22, "completed": true}
            ]]
        });
        let draft = derive_draft(&session);
        assert_eq!(draft.ally_bans, Some(vec![103, 64]));
        // The same champion banned by both sides shows on both.
        assert_eq!(draft.enemy_bans, Some(vec![238, 103]));
        assert_eq!(draft.bans, Some(vec![103, 238, 64]));
    }

    #[test]
    fn a_side_holds_five_bans_at_most_and_none_is_absent() {
        let session = json!({"bans": {"myTeamBans": [1, 2, 3, 4, 5, 6], "theirTeamBans": []}});
        let draft = derive_draft(&session);
        assert_eq!(draft.ally_bans, Some(vec![1, 2, 3, 4, 5]));
        assert_eq!(draft.enemy_bans, None);
        // A ban action of an unknown cell is put on the side the client names.
        let session = json!({"actions": [[
            {"type": "ban", "actorCellId": 7, "championId": 9, "completed": true, "isAllyAction": false},
            {"type": "ban", "actorCellId": 8, "championId": 10, "completed": true}
        ]]});
        let draft = derive_draft(&session);
        assert_eq!((draft.ally_bans, draft.enemy_bans), (None, Some(vec![9])));
    }
}
