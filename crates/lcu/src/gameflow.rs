//! Gameflow (client phase + queue) parsing. Pure: no I/O here.
//!
//! Endpoints and shapes, from the community-generated LCU schema
//! (hasagi-types, `LolGameflowGameflowPhase` / `LolGameflowGameflowSession`):
//! `GET /lol-gameflow/v1/gameflow-phase` answers a bare JSON string
//! (`"ChampSelect"`); `GET /lol-gameflow/v1/session` answers
//! `{phase, gameData: {queue: {id, ...}, ...}, ...}`. Riot publishes no
//! official reference for these local endpoints.

use hpl_shared::GameflowPhase;
use serde_json::Value;

pub const PHASE_PATH: &str = "/lol-gameflow/v1/gameflow-phase";
pub const SESSION_PATH: &str = "/lol-gameflow/v1/session";
pub const PHASE_TOPIC: &str = "OnJsonApiEvent_lol-gameflow_v1_gameflow-phase";

/// Phase from a JSON string payload (initial GET or event `data`).
/// `None` when the payload is not a string.
pub fn parse_phase(value: &Value) -> Option<GameflowPhase> {
    value.as_str().map(GameflowPhase::from_lcu)
}

/// Queue id from a `/lol-gameflow/v1/session` payload (`gameData.queue.id`).
pub fn queue_id_of(session: &Value) -> Option<u32> {
    session
        .pointer("/gameData/queue/id")?
        .as_u64()
        .and_then(|v| u32::try_from(v).ok())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_known_unknown_and_malformed_phases() {
        assert_eq!(
            parse_phase(&json!("ChampSelect")),
            Some(GameflowPhase::ChampSelect)
        );
        assert_eq!(parse_phase(&json!("None")), Some(GameflowPhase::Idle));
        assert_eq!(
            parse_phase(&json!("SomethingNew")),
            Some(GameflowPhase::Other("SomethingNew".into()))
        );
        assert_eq!(parse_phase(&json!(null)), None);
        assert_eq!(parse_phase(&json!({"phase": "Lobby"})), None);
    }

    #[test]
    fn reads_queue_id_with_tolerance() {
        let s = json!({"phase": "ChampSelect", "gameData": {"queue": {"id": 450, "mapId": 12}}});
        assert_eq!(queue_id_of(&s), Some(450));
        assert_eq!(queue_id_of(&json!({"phase": "Lobby"})), None);
        assert_eq!(
            queue_id_of(&json!({"gameData": {"queue": {"id": -1}}})),
            None
        );
        assert_eq!(
            queue_id_of(&json!({"gameData": {"queue": {"id": "x"}}})),
            None
        );
    }
}
