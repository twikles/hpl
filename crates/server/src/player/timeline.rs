//! Compact form of a match-v5 timeline (`MatchTimelineDto`): who killed whom
//! and what was bought. Participant ids are turned into positions in
//! `MatchSummary.participants` through the puuids of the body, and no puuid is
//! kept.

use hpl_shared::{
    ItemEvent, KillEvent, MatchSummary, MatchTimeline, ObjectiveEvent, ObjectiveKind,
    TimelineEvents,
};
use serde_json::Value;

use crate::crawler::extract::remove_last;

/// Position in the summary of each timeline participant id (index 0 = id 1).
fn positions(body: &Value, summary: &MatchSummary) -> Vec<usize> {
    let players = &summary.participants;
    (1..=players.len())
        .map(|id| {
            let puuid = body["info"]["participants"]
                .as_array()
                .into_iter()
                .flatten()
                .find(|p| p["participantId"].as_u64() == Some(id as u64))
                .and_then(|p| p["puuid"].as_str())
                .or_else(|| body["metadata"]["participants"][id - 1].as_str());
            let mut found = players
                .iter()
                .enumerate()
                .filter(|(_, p)| Some(p.puuid.as_str()) == puuid);
            match (found.next(), found.next()) {
                (Some((i, _)), None) => i,
                // Bots share a puuid: the ids then follow the match body.
                _ => id - 1,
            }
        })
        .collect()
}

/// `None` when the body has no frames (unreadable).
pub fn parse_timeline(body: &Value, summary: &MatchSummary) -> Option<MatchTimeline> {
    let frames = body["info"]["frames"].as_array()?;
    let n = summary.participants.len();
    let positions = positions(body, summary);
    let at = |v: &Value| {
        let id = usize::try_from(v.as_u64()?).ok()?;
        positions.get(id.checked_sub(1)?).copied()
    };
    let mut t = MatchTimeline {
        kills: vec![vec![0; n]; n],
        executions: vec![0; n],
        items: vec![Vec::new(); n],
        gold: vec![Vec::with_capacity(frames.len()); n],
        xp: vec![Vec::with_capacity(frames.len()); n],
        skills: vec![Vec::new(); n],
        cs: vec![Vec::with_capacity(frames.len()); n],
        damage: vec![Vec::with_capacity(frames.len()); n],
        events: None,
    };
    let (mut has_cs, mut has_damage) = (false, false);
    let mut events = TimelineEvents {
        wards: vec![Vec::new(); n],
        positions: vec![Vec::with_capacity(frames.len()); n],
        ..TimelineEvents::default()
    };
    let slot = |v: &Value| at(v).and_then(|i| u8::try_from(i).ok());
    let slots = |v: &Value| -> Vec<u8> {
        v.as_array()
            .into_iter()
            .flatten()
            .filter_map(slot)
            .collect()
    };
    let small = |v: &Value| u32::try_from(v.as_u64().unwrap_or(0)).unwrap_or(u32::MAX);
    for frame in frames {
        let mut read = vec![(0, 0, 0, 0); n];
        let mut stand = vec![[0, 0]; n];
        for (id, p) in frame["participantFrames"].as_object().into_iter().flatten() {
            let player = id.parse::<u64>().ok().and_then(|i| at(&Value::from(i)));
            if let Some(here) = player.and_then(|i| stand.get_mut(i)) {
                *here = [small(&p["position"]["x"]), small(&p["position"]["y"])];
            }
            if let Some(slot) = player.and_then(|i| read.get_mut(i)) {
                let number = |key: &str| u32::try_from(p[key].as_u64().unwrap_or(0));
                let minions = p["minionsKilled"].as_u64();
                let monsters = p["jungleMinionsKilled"].as_u64();
                let dealt = p["damageStats"]["totalDamageDoneToChampions"].as_u64();
                has_cs |= minions.is_some() || monsters.is_some();
                has_damage |= dealt.is_some();
                let kept = |v: u64| u32::try_from(v).unwrap_or(u32::MAX);
                *slot = (
                    number("totalGold").unwrap_or(u32::MAX),
                    number("xp").unwrap_or(u32::MAX),
                    kept(minions.unwrap_or(0).saturating_add(monsters.unwrap_or(0))),
                    kept(dealt.unwrap_or(0)),
                );
            }
        }
        for (i, (gold, xp, cs, damage)) in read.into_iter().enumerate() {
            t.gold[i].push(gold);
            t.xp[i].push(xp);
            t.cs[i].push(cs);
            t.damage[i].push(damage);
        }
        for (i, here) in stand.into_iter().enumerate() {
            events.positions[i].push(here);
        }
    }
    if !has_cs {
        t.cs.clear();
    }
    if !has_damage {
        t.damage.clear();
    }
    for ev in frames
        .iter()
        .flat_map(|f| f["events"].as_array().into_iter().flatten())
    {
        let kind = ev["type"].as_str().unwrap_or_default();
        if kind == "CHAMPION_KILL" {
            let Some(victim) = at(&ev["victimId"]) else {
                continue;
            };
            if let Some(dead) = slot(&ev["victimId"]) {
                events.kills.push(KillEvent {
                    at_ms: small(&ev["timestamp"]),
                    killer: slot(&ev["killerId"]),
                    victim: dead,
                    assists: slots(&ev["assistingParticipantIds"]),
                    x: small(&ev["position"]["x"]),
                    y: small(&ev["position"]["y"]),
                });
            }
            if ev["killerId"].as_u64() == Some(0) {
                t.executions[victim] += 1;
            } else if let Some(killer) = at(&ev["killerId"]) {
                t.kills[killer][victim] += 1;
            }
            continue;
        }
        if kind == "ELITE_MONSTER_KILL" {
            let monster = match ev["monsterType"].as_str().unwrap_or_default() {
                "DRAGON" => ObjectiveKind::Dragon,
                "BARON_NASHOR" => ObjectiveKind::Baron,
                "RIFTHERALD" => ObjectiveKind::Herald,
                "HORDE" => ObjectiveKind::Grubs,
                "ATAKHAN" => ObjectiveKind::Atakhan,
                _ => continue,
            };
            let mut players = slots(&ev["assistingParticipantIds"]);
            players.extend(slot(&ev["killerId"]));
            events.objectives.push(ObjectiveEvent {
                at_ms: small(&ev["timestamp"]),
                kind: monster,
                team_id: u16::try_from(small(&ev["killerTeamId"])).unwrap_or(0),
                players,
                x: small(&ev["position"]["x"]),
                y: small(&ev["position"]["y"]),
            });
            continue;
        }
        if kind == "WARD_PLACED" {
            let kept = matches!(
                ev["wardType"].as_str(),
                Some("YELLOW_TRINKET" | "SIGHT_WARD" | "CONTROL_WARD" | "BLUE_TRINKET")
            );
            if let Some(player) = at(&ev["creatorId"]).filter(|_| kept) {
                events.wards[player].push(small(&ev["timestamp"]));
            }
            continue;
        }
        let Some(player) = at(&ev["participantId"]) else {
            continue;
        };
        if kind == "SKILL_LEVEL_UP" {
            let slot = ev["skillSlot"].as_u64().and_then(|s| u8::try_from(s).ok());
            if let Some(slot @ 1..=4) = slot.filter(|_| ev["levelUpType"] != "EVOLVE") {
                t.skills[player].push(slot);
            }
            continue;
        }
        let items = &mut t.items[player];
        match kind {
            "ITEM_PURCHASED" | "ITEM_SOLD" => {
                if let (Some(item), Some(ts)) = (ev["itemId"].as_u64(), ev["timestamp"].as_u64()) {
                    items.push(ItemEvent {
                        at_ms: u32::try_from(ts).unwrap_or(u32::MAX),
                        item_id: u32::try_from(item).unwrap_or_default(),
                        sold: kind == "ITEM_SOLD",
                    });
                }
            }
            // `beforeId` is the purchase cancelled; `afterId` (with no
            // `beforeId`) is the item a cancelled sale gives back.
            "ITEM_UNDO" => {
                let id = |key: &str| ev[key].as_u64().filter(|i| *i > 0);
                if let Some(item) = id("beforeId") {
                    remove_last(items, |e| !e.sold && u64::from(e.item_id) == item);
                } else if let Some(item) = id("afterId") {
                    remove_last(items, |e| e.sold && u64::from(e.item_id) == item);
                }
            }
            _ => {}
        }
    }
    t.events = Some(events);
    Some(t)
}

#[cfg(test)]
mod tests {
    use hpl_shared::{ItemEvent, ObjectiveKind};
    use serde_json::json;

    use super::*;

    fn summary() -> MatchSummary {
        let mut body: Value =
            serde_json::from_str(include_str!("../../tests/fixtures/match_full.json")).unwrap();
        for i in 0..10 {
            body["info"]["participants"][i]["puuid"] = json!(format!("p{i}"));
        }
        super::super::parse::parse_match(&body).unwrap()
    }

    /// Timeline participant `n` is the summary's player `10 - n` (reversed).
    fn body(events: Value) -> Value {
        let participants: Vec<Value> = (1..=10)
            .map(|n| json!({"participantId": n, "puuid": format!("p{}", 10 - n)}))
            .collect();
        json!({"info": {"participants": participants, "frames": [{"events": events}]}})
    }

    fn ev(kind: &str, pid: u64, ts: u64, extra: Value) -> Value {
        let mut e = json!({"type": kind, "participantId": pid, "timestamp": ts});
        for (k, v) in extra.as_object().into_iter().flatten() {
            e[k] = v.clone();
        }
        e
    }

    #[test]
    fn kills_follow_the_summary_order_and_executions_stay_apart() {
        let kill = |k: u64, v: u64| json!({"type": "CHAMPION_KILL", "killerId": k, "victimId": v, "timestamp": 1});
        let t = parse_timeline(
            &body(json!([kill(1, 6), kill(1, 6), kill(0, 2)])),
            &summary(),
        )
        .unwrap();
        assert_eq!((t.kills.len(), t.kills[0].len()), (10, 10));
        // Ids 1 and 6 are players 9 and 4.
        assert_eq!(t.kills[9][4], 2);
        assert_eq!(t.kills.iter().flatten().sum::<u32>(), 2);
        assert_eq!(t.executions[8], 1);
        assert_eq!(t.executions.iter().sum::<u32>(), 1);
    }

    #[test]
    fn undone_purchases_and_sales_are_absent() {
        let id = |i: u32| json!({ "itemId": i });
        let t = parse_timeline(
            &body(json!([
                ev("ITEM_PURCHASED", 10, 10, id(1055)),
                ev("ITEM_PURCHASED", 10, 20, id(2003)),
                ev("ITEM_UNDO", 10, 25, json!({"beforeId": 2003, "afterId": 0})),
                ev("ITEM_SOLD", 10, 30, id(1055)),
                ev("ITEM_UNDO", 10, 35, json!({"beforeId": 0, "afterId": 1055})),
                ev("ITEM_SOLD", 10, 40, id(1055)),
                ev("ITEM_DESTROYED", 10, 50, id(9)),
            ])),
            &summary(),
        )
        .unwrap();
        let item = |at_ms, sold| ItemEvent {
            at_ms,
            item_id: 1055,
            sold,
        };
        assert_eq!(t.items[0], [item(10, false), item(40, true)]);
        assert_eq!(t.items.len(), 10);
        assert!(t.items[1..].iter().all(Vec::is_empty));
        assert!(!serde_json::to_string(&t).unwrap().contains("p0"));
    }

    #[test]
    fn a_body_without_frames_is_unreadable() {
        assert!(parse_timeline(&json!({"status": {}}), &summary()).is_none());
    }

    #[test]
    fn gold_and_xp_follow_each_minute_and_skills_their_order() {
        // Timeline participant 10 is the summary's first player.
        let frame = |gold: u64, events: Value| {
            json!({"participantFrames": {"10": {"totalGold": gold, "xp": gold / 2}},
                "events": events})
        };
        let level = |slot: u64, kind: &str| {
            json!({"type": "SKILL_LEVEL_UP", "participantId": 10, "skillSlot": slot,
                "levelUpType": kind, "timestamp": 1})
        };
        let mut body = body(json!([]));
        body["info"]["frames"] = json!([
            frame(500, json!([level(1, "NORMAL")])),
            frame(
                900,
                json!([level(3, "EVOLVE"), level(3, "NORMAL"), level(9, "NORMAL")])
            ),
        ]);
        let t = parse_timeline(&body, &summary()).unwrap();
        assert_eq!(t.gold[0], [500, 900]);
        assert_eq!(t.xp[0], [250, 450]);
        // A frame that says nothing of a player counts as 0, to stay aligned.
        assert_eq!(t.gold[1], [0, 0]);
        // Evolutions and unknown slots are not skill points.
        assert_eq!(t.skills[0], [1, 3]);
    }

    #[test]
    fn cs_and_champion_damage_follow_each_minute_when_riot_gives_them() {
        let mut body = body(json!([]));
        body["info"]["frames"] = json!([{"participantFrames": {"10": {
            "minionsKilled": 80, "jungleMinionsKilled": 12,
            "damageStats": {"totalDamageDoneToChampions": 4200}
        }}, "events": []}]);
        let t = parse_timeline(&body, &summary()).unwrap();
        assert_eq!((t.cs[0][0], t.damage[0][0]), (92, 4200));
        assert_eq!((t.cs.len(), t.damage.len()), (10, 10));
        // Nothing said by any frame: no series rather than zeros.
        body["info"]["frames"] =
            json!([{"participantFrames": {"10": {"totalGold": 1}}, "events": []}]);
        let t = parse_timeline(&body, &summary()).unwrap();
        assert!(t.cs.is_empty() && t.damage.is_empty());
    }

    #[test]
    fn kills_objectives_wards_and_positions_keep_their_time_place_and_players() {
        let at = json!({"x": 100, "y": 200});
        let mut body = body(json!([]));
        body["info"]["frames"] = json!([{"participantFrames": {"10": {"position": at}}, "events": [
            {"type": "CHAMPION_KILL", "killerId": 1, "victimId": 6, "timestamp": 5,
                "assistingParticipantIds": [2], "position": at},
            {"type": "ELITE_MONSTER_KILL", "killerId": 2, "killerTeamId": 200,
                "monsterType": "BARON_NASHOR", "timestamp": 7, "position": at},
            {"type": "ELITE_MONSTER_KILL", "killerTeamId": 100, "monsterType": "UNKNOWN",
                "timestamp": 8, "position": at},
            {"type": "WARD_PLACED", "creatorId": 10, "wardType": "YELLOW_TRINKET", "timestamp": 9},
            {"type": "WARD_PLACED", "creatorId": 10, "wardType": "TEEMO_MUSHROOM", "timestamp": 10}
        ]}]);
        let events = parse_timeline(&body, &summary()).unwrap().events.unwrap();
        let kill = &events.kills[0];
        assert_eq!(
            (kill.at_ms, kill.killer, kill.victim, &kill.assists[..]),
            (5, Some(9), 4, &[8u8][..])
        );
        assert_eq!((kill.x, kill.y), (100, 200));
        assert_eq!(events.objectives.len(), 1);
        let baron = &events.objectives[0];
        assert_eq!(baron.kind, ObjectiveKind::Baron);
        assert_eq!((baron.team_id, &baron.players[..]), (200, &[8u8][..]));
        assert_eq!(events.wards[0], [9]);
        assert_eq!(events.wards.len(), 10);
        assert_eq!(events.positions[0], [[100, 200]]);
        // A frame without a player's position keeps the minutes aligned.
        assert_eq!(events.positions[1], [[0, 0]]);
    }
}
