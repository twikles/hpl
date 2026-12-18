//! The player's own solo/duo tier, from the official LCU endpoint
//! `GET /lol-ranked/v1/current-ranked-stats`.

use crate::client::LcuClient;
use hpl_shared::Tier;
use serde_json::Value;

pub const RANKED_STATS_PATH: &str = "/lol-ranked/v1/current-ranked-stats";
const SOLO_QUEUE: &str = "RANKED_SOLO_5x5";

/// Solo/duo tier in a `current-ranked-stats` body: `queueMap.RANKED_SOLO_5x5.tier`,
/// or the matching entry of `queues` when `queueMap` is missing. `None` when
/// unranked (`""`, `"NONE"`) or absent.
pub fn solo_tier(body: &Value) -> Option<Tier> {
    let from_map = body["queueMap"][SOLO_QUEUE]["tier"].as_str();
    let from_list = || {
        body["queues"]
            .as_array()?
            .iter()
            .find(|q| q["queueType"] == SOLO_QUEUE)?["tier"]
            .as_str()
    };
    Tier::from_riot(from_map.or_else(from_list)?)
}

/// Reads the player's solo/duo tier; `None` when unranked or when the client
/// does not answer (the caller then falls back to every rank).
pub async fn fetch_solo_tier(client: &LcuClient) -> Option<Tier> {
    match client.get::<Value>(RANKED_STATS_PATH).await {
        Ok(body) => solo_tier(&body),
        Err(e) => {
            tracing::debug!("rang solo/duo indisponible : {e}");
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_queue_map_then_queues() {
        let v = json!({"queueMap": {"RANKED_SOLO_5x5": {"tier": "EMERALD"}}});
        assert_eq!(solo_tier(&v), Some(Tier::Emerald));
        let v = json!({"queues": [
            {"queueType": "RANKED_FLEX_SR", "tier": "IRON"},
            {"queueType": "RANKED_SOLO_5x5", "tier": "CHALLENGER"}
        ]});
        assert_eq!(solo_tier(&v), Some(Tier::Challenger));
    }

    #[test]
    fn unranked_or_missing_is_none() {
        for v in [
            json!({"queueMap": {"RANKED_SOLO_5x5": {"tier": ""}}}),
            json!({"queueMap": {"RANKED_SOLO_5x5": {"tier": "NONE"}}}),
            json!({"queueMap": {"RANKED_FLEX_SR": {"tier": "GOLD"}}}),
            json!({}),
            Value::Null,
        ] {
            assert_eq!(solo_tier(&v), None, "{v}");
        }
    }
}
