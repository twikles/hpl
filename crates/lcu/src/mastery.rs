//! Champion mastery of the connected player, read from the local League client
//! with one GET: nothing is sent to it.
//!
//! Endpoint and field names: `swagger.json` of
//! github.com/dysolix/hasagi-types
//! (`GET /lol-champion-mastery/v1/local-player/champion-mastery`).

use hpl_shared::ChampionMastery;
use serde_json::Value;

use crate::client::LcuClient;

const PATH: &str = "/lol-champion-mastery/v1/local-player/champion-mastery";

/// The endpoint's body; an unexpected entry is skipped.
pub fn parse_mastery(body: &Value) -> Vec<ChampionMastery> {
    body.as_array()
        .into_iter()
        .flatten()
        .filter_map(|e| {
            let number = |key: &str| e.get(key).and_then(Value::as_u64);
            Some(ChampionMastery {
                champion_id: u32::try_from(number("championId")?)
                    .ok()
                    .filter(|id| *id > 0)?,
                level: u32::try_from(number("championLevel")?).ok()?,
                points: number("championPoints")?,
            })
        })
        .collect()
}

/// Empty when the client does not answer or does not know this endpoint.
pub async fn champion_mastery(client: &LcuClient) -> Vec<ChampionMastery> {
    match client.get::<Value>(PATH).await {
        Ok(body) => parse_mastery(&body),
        Err(e) => {
            tracing::warn!("champion mastery: {e}");
            Vec::new()
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn mastery_entries_are_read_and_unexpected_ones_skipped() {
        let body = json!([
            {"championId": 22, "championLevel": 7, "championPoints": 123456, "puuid": "x"},
            {"championId": 99, "championLevel": 0, "championPoints": 0},
            {"championId": 0, "championLevel": 3, "championPoints": 5},
            {"championLevel": 3, "championPoints": 5},
            {"championId": 1, "championLevel": 3},
            "?"
        ]);
        let m = |champion_id, level, points| ChampionMastery {
            champion_id,
            level,
            points,
        };
        assert_eq!(parse_mastery(&body), [m(22, 7, 123_456), m(99, 0, 0)]);
        assert!(parse_mastery(&json!({"errorCode": "RPC_ERROR"})).is_empty());
    }
}
