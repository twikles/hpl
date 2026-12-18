//! Pure derivation of the local player's selection from a champ-select session.

use hpl_shared::{Role, Selection};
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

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
}
