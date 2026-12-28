//! Champion mastery of the connected player, read from the local League client
//! with one GET: nothing is sent to it.
//!
//! Endpoint and field names: `swagger.json` of
//! github.com/dysolix/hasagi-types
//! (`GET /lol-champion-mastery/v1/local-player/champion-mastery`).

use hpl_shared::{ChampionMastery, Familiarity};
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

/// Under this, the champion was hardly played (a game is worth about 1000).
const RARE_POINTS: u64 = 5_000;

/// `None` for an empty list: nothing was read, which says nothing of the player.
pub fn familiarity(list: &[ChampionMastery], champion_id: u32) -> Option<Familiarity> {
    if list.is_empty() || champion_id == 0 {
        return None;
    }
    let points = list
        .iter()
        .find(|m| m.champion_id == champion_id)
        .map_or(0, |m| m.points);
    match points {
        0 => Some(Familiarity::FirstTime),
        p if p < RARE_POINTS => Some(Familiarity::Rare),
        _ => None,
    }
}

/// Another player's mastery, by the puuid champ select gives.
pub async fn mastery_of(client: &LcuClient, puuid: &str) -> Vec<ChampionMastery> {
    let path = format!("/lol-champion-mastery/v1/{puuid}/champion-mastery");
    match client.get::<Value>(&path).await {
        Ok(body) => parse_mastery(&body),
        Err(e) => {
            tracing::warn!("champion mastery of an ally: {e}");
            Vec::new()
        }
    }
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
    fn familiarity_needs_a_read_list() {
        let played = |points| {
            [ChampionMastery {
                champion_id: 22,
                level: 1,
                points,
            }]
        };
        assert_eq!(familiarity(&[], 22), None);
        assert_eq!(
            familiarity(&played(9_000), 99),
            Some(Familiarity::FirstTime)
        );
        assert_eq!(familiarity(&played(4_999), 22), Some(Familiarity::Rare));
        assert_eq!(familiarity(&played(5_000), 22), None);
    }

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
