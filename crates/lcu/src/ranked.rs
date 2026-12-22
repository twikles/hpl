//! The player's own solo/duo tier, from the official LCU endpoint
//! `GET /lol-ranked/v1/current-ranked-stats`.
//!
//! Fields of a queue entry (`tier`, `division`, `leaguePoints`, `wins`,
//! `losses`, `isProvisional`) as typed by the community schema
//! <https://github.com/dysolix/hasagi-types> (`LolRankedRankedQueueStats`);
//! Riot publishes no reference for this local endpoint.

use crate::client::{LcuClient, LcuError};
use hpl_shared::{LpChange, LpRank, Tier};
use serde_json::Value;

pub const RANKED_STATS_PATH: &str = "/lol-ranked/v1/current-ranked-stats";
const SOLO_QUEUE: &str = "RANKED_SOLO_5x5";
const FLEX_QUEUE: &str = "RANKED_FLEX_SR";
const DIVISIONS: [&str; 4] = ["IV", "III", "II", "I"];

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

/// Reads the player's solo/duo tier; `Ok(None)` when unranked. An error
/// (client not ready, timeout) is not « unranked »: the caller keeps the tier
/// it already knows.
pub async fn fetch_solo_tier(client: &LcuClient) -> Result<Option<Tier>, LcuError> {
    let body = client
        .get::<Value>(RANKED_STATS_PATH)
        .await
        .inspect_err(|e| {
            tracing::debug!("rang solo/duo indisponible : {e}");
        })?;
    Ok(solo_tier(&body))
}

/// Ranked queue name of a gameflow queue id; `None` for unranked queues.
pub fn ranked_queue(queue_id: u32) -> Option<&'static str> {
    match queue_id {
        420 => Some(SOLO_QUEUE),
        440 => Some(FLEX_QUEUE),
        _ => None,
    }
}

/// The player's standing in one queue, with the game counts that tell whether
/// the client has already applied a game.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Standing {
    pub rank: LpRank,
    wins: Option<u64>,
    losses: Option<u64>,
}

/// Standing in `queue`; `None` when unranked, in placements or incomplete.
pub fn standing(body: &Value, queue: &str) -> Option<Standing> {
    let entry = body["queueMap"].get(queue).or_else(|| {
        body["queues"]
            .as_array()?
            .iter()
            .find(|q| q["queueType"] == queue)
    })?;
    if entry["isProvisional"] == true {
        return None;
    }
    let rank = LpRank {
        tier: entry["tier"].as_str()?.to_string(),
        division: entry["division"].as_str().unwrap_or_default().to_string(),
        lp: u32::try_from(entry["leaguePoints"].as_u64()?).ok()?,
    };
    points(&rank)?;
    Some(Standing {
        rank,
        wins: entry["wins"].as_u64(),
        losses: entry["losses"].as_u64(),
    })
}

/// Position on one scale: 400 per tier, 100 per division, plus the LP. Master
/// and above share the same base (no division, common LP).
fn points(rank: &LpRank) -> Option<i64> {
    const TIERS: [Tier; 7] = [
        Tier::Iron,
        Tier::Bronze,
        Tier::Silver,
        Tier::Gold,
        Tier::Platinum,
        Tier::Emerald,
        Tier::Diamond,
    ];
    let lp = i64::from(rank.lp);
    let base = match Tier::from_riot(&rank.tier)? {
        Tier::Master | Tier::Grandmaster | Tier::Challenger => 7 * 400,
        tier => {
            let t = TIERS.iter().position(|x| *x == tier)? as i64;
            let d = DIVISIONS.iter().position(|x| *x == rank.division)? as i64;
            t * 400 + d * 100
        }
    };
    Some(base + lp)
}

/// LP change between two standings of the same queue.
pub fn lp_change(before: &Standing, after: &Standing) -> Option<LpChange> {
    let delta = points(&after.rank)? - points(&before.rank)?;
    Some(LpChange {
        before: before.rank.clone(),
        after: after.rank.clone(),
        delta: i32::try_from(delta).ok()?,
    })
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

    fn at(tier: &str, division: &str, lp: u32) -> Standing {
        let body = json!({"queueMap": {"RANKED_FLEX_SR": {
            "tier": tier, "division": division, "leaguePoints": lp}}});
        standing(&body, FLEX_QUEUE).unwrap()
    }

    #[test]
    fn lp_change_crosses_divisions_tiers_and_the_apex() {
        for (before, after, delta) in [
            (at("GOLD", "II", 90), at("GOLD", "I", 10), 20),
            (at("GOLD", "IV", 0), at("SILVER", "I", 75), -25),
            (at("DIAMOND", "I", 90), at("MASTER", "NA", 10), 20),
            (at("MASTER", "NA", 500), at("GRANDMASTER", "NA", 519), 19),
        ] {
            assert_eq!(lp_change(&before, &after).unwrap().delta, delta);
        }
    }

    #[test]
    fn placements_unranked_and_missing_lp_have_no_standing() {
        for entry in [
            json!({"tier": "GOLD", "division": "I", "leaguePoints": 1, "isProvisional": true}),
            json!({"tier": "NONE", "division": "NA", "leaguePoints": 0}),
            json!({"tier": "GOLD", "division": "NA", "leaguePoints": 1}),
            json!({"tier": "GOLD", "division": "I"}),
        ] {
            let body = json!({"queueMap": {"RANKED_SOLO_5x5": entry}});
            assert_eq!(standing(&body, SOLO_QUEUE), None, "{body}");
        }
        let list = json!({"queues": [{"queueType": "RANKED_SOLO_5x5",
            "tier": "IRON", "division": "IV", "leaguePoints": 3}]});
        assert_eq!(standing(&list, SOLO_QUEUE).unwrap().rank.lp, 3);
        assert_eq!(ranked_queue(420), Some(SOLO_QUEUE));
        assert_eq!(ranked_queue(440), Some(FLEX_QUEUE));
        assert_eq!(ranked_queue(450), None);
    }
}
