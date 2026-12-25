use std::collections::HashMap;

use hpl_shared::{Role, Skill};
use serde_json::Value;

use crate::ddragon::{patch_of, ItemKind};
use crate::types::{BuildExtra, BuildRow};

const START_WINDOW_MS: u64 = 90_000;
const SKILL_PATH_LEN: usize = 11;
/// Elemental dragons a team needs for the soul (Riot gives no « soul » field:
/// this is the game's rule, applied to the `ELITE_MONSTER_KILL` events).
const DRAKES_FOR_SOUL: u32 = 4;

struct Purchase {
    item: u32,
    ts: u64,
}

/// Objets légendaires retenus par partie, dans l'ordre d'achat.
const LEGENDARY_SLOTS: usize = 5;

fn ids(v: &Value, key: &str) -> Option<Vec<u32>> {
    v.as_array()?
        .iter()
        .map(|s| s[key].as_u64().map(|n| n as u32))
        .collect()
}

fn num(v: &Value) -> Option<u32> {
    v.as_u64().and_then(|n| u32::try_from(n).ok())
}

/// Riot gives `gameDuration` in seconds, but in milliseconds for games
/// before patch ~11.20: anything above 100 000 s (27 h) is milliseconds.
pub(crate) fn duration_s(v: &Value) -> Option<u32> {
    let n = num(v)?;
    Some(if n > 100_000 { n / 1000 } else { n })
}

/// Games shorter than this are remakes.
const REMAKE_S: u32 = 300;

/// A remake counts for nothing. A game without a duration is kept.
pub fn is_remake(info: &Value) -> bool {
    duration_s(&info["gameDuration"]).is_some_and(|d| d < REMAKE_S)
        || info["participants"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|p| p["gameEndedInEarlySurrender"].as_bool() == Some(true))
}

/// `EUW1_123` -> `euw1`.
fn platform_of(match_id: &str) -> Option<String> {
    let (p, _) = match_id.split_once('_')?;
    (!p.is_empty()).then(|| p.to_lowercase())
}

fn skill_of(slot: u64) -> Option<Skill> {
    match slot {
        1 => Some(Skill::Q),
        2 => Some(Skill::W),
        3 => Some(Skill::E),
        4 => Some(Skill::R),
        _ => None,
    }
}

/// Purchases (undo applied) and normal skill-ups of one participant, in event order.
/// Drops the latest entry an `ITEM_UNDO` event cancels.
pub(crate) fn remove_last<T>(list: &mut Vec<T>, cancelled: impl Fn(&T) -> bool) {
    if let Some(i) = list.iter().rposition(cancelled) {
        list.remove(i);
    }
}

fn timeline_for(timeline: &Value, pid: u64) -> (Vec<Purchase>, Vec<Skill>) {
    let mut purchases: Vec<Purchase> = Vec::new();
    let mut skills = Vec::new();
    let frames = timeline["info"]["frames"].as_array().into_iter().flatten();
    for ev in frames.flat_map(|f| f["events"].as_array().into_iter().flatten()) {
        if ev["participantId"].as_u64() != Some(pid) {
            continue;
        }
        match ev["type"].as_str() {
            Some("ITEM_PURCHASED") => {
                if let (Some(item), Some(ts)) = (ev["itemId"].as_u64(), ev["timestamp"].as_u64()) {
                    purchases.push(Purchase {
                        item: item as u32,
                        ts,
                    });
                }
            }
            Some("ITEM_UNDO") => {
                if let Some(before) = ev["beforeId"].as_u64() {
                    remove_last(&mut purchases, |p| u64::from(p.item) == before);
                }
            }
            Some("SKILL_LEVEL_UP") if ev["levelUpType"].as_str() == Some("NORMAL") => {
                if let Some(s) = ev["skillSlot"].as_u64().and_then(skill_of) {
                    skills.push(s);
                }
            }
            _ => {}
        }
    }
    (purchases, skills)
}

/// Q, W, E in the order they are maxed: the order each reached 5 points.
/// `None` until two of them have: a game that stops sooner does not show it,
/// and nothing is assumed about the spells still under 5.
pub(crate) fn decided_order(skills: &[Skill]) -> Option<[Skill; 3]> {
    let reached = |s: Skill| {
        skills
            .iter()
            .enumerate()
            .filter(|(_, x)| **x == s)
            .nth(4)
            .map_or(usize::MAX, |(i, _)| i)
    };
    let mut order = [Skill::Q, Skill::W, Skill::E];
    order.sort_by_key(|s| reached(*s));
    (reached(order[1]) != usize::MAX).then_some(order)
}

fn extract_one(
    p: &Value,
    match_id: &str,
    patch: &str,
    game: &Value,
    timeline: &Value,
    items: &HashMap<u32, ItemKind>,
) -> Option<BuildRow> {
    let role = Role::from_team_position(p["teamPosition"].as_str()?)?;
    let pid = p["participantId"].as_u64()?;
    let champion_id = p["championId"].as_u64()? as u32;

    let styles = p["perks"]["styles"].as_array()?;
    let (primary, sub) = (styles.first()?, styles.get(1)?);
    let mut perk_ids = ids(&primary["selections"], "perk")?;
    perk_ids.extend(ids(&sub["selections"], "perk")?);
    let stats = &p["perks"]["statPerks"];
    let shard_ids = ["offense", "flex", "defense"]
        .iter()
        .map(|k| stats[*k].as_u64().map(|n| n as u32))
        .collect::<Option<Vec<_>>>()?;

    let mut spells = [
        p["summoner1Id"].as_u64()? as u32,
        p["summoner2Id"].as_u64()? as u32,
    ];
    spells.sort_unstable();

    let (purchases, skills) = timeline_for(timeline, pid);

    let mut start_items: Vec<u32> = purchases
        .iter()
        .filter(|b| b.ts <= START_WINDOW_MS)
        .map(|b| b.item)
        .collect();
    start_items.sort_unstable();

    // Les trois premiers forment le build ; les suivants ne servent qu'aux options.
    let mut core_items: Vec<u32> = Vec::new();
    let mut core_times_min = Vec::new();
    let mut boots = None;
    for b in &purchases {
        match items.get(&b.item) {
            Some(ItemKind::Legendary)
                if core_items.len() < LEGENDARY_SLOTS && !core_items.contains(&b.item) =>
            {
                core_items.push(b.item);
                core_times_min.push((b.ts as f64 / 60_000.0).round() as u32);
            }
            Some(ItemKind::Boots) if boots.is_none() => boots = Some(b.item),
            _ => {}
        }
    }

    Some(BuildRow {
        match_id: match_id.to_string(),
        patch: patch.to_string(),
        champion_id,
        role,
        win: p["win"].as_bool()?,
        primary_style_id: primary["style"].as_u64()? as u32,
        sub_style_id: sub["style"].as_u64()? as u32,
        perk_ids,
        shard_ids,
        spells,
        start_items,
        core_items,
        core_times_min,
        boots,
        skill_max_order: decided_order(&skills),
        skill_path: skills.into_iter().take(SKILL_PATH_LEN).collect(),
        extra: BuildExtra {
            team_id: num(&p["teamId"]),
            duration_s: duration_s(&game["gameDuration"]),
            queue_id: num(&game["queueId"]),
            platform: platform_of(match_id),
            kills: num(&p["kills"]),
            deaths: num(&p["deaths"]),
            assists: num(&p["assists"]),
            cs: match (
                num(&p["totalMinionsKilled"]),
                num(&p["neutralMinionsKilled"]),
            ) {
                (None, None) => None,
                (a, b) => Some(a.unwrap_or(0).saturating_add(b.unwrap_or(0))),
            },
            gold: num(&p["goldEarned"]),
            damage: num(&p["totalDamageDealtToChampions"]),
            vision_score: num(&p["visionScore"]),
            damage_taken: num(&p["totalDamageTaken"]),
        },
    })
}

/// The dragon soul of a game, from its timeline: `("", 0)` when no team took
/// one, else its element (`FIRE`, `HEXTECH`…) and the team (100 or 200).
/// `None` (unknown) when the timeline cannot tell.
pub fn dragon_soul(timeline: &Value) -> Option<(String, u32)> {
    let frames = timeline["info"]["frames"]
        .as_array()
        .filter(|f| !f.is_empty())?;
    let mut drakes = [0u32; 2];
    for ev in frames
        .iter()
        .flat_map(|f| f["events"].as_array().into_iter().flatten())
    {
        if ev["type"] != "ELITE_MONSTER_KILL" || ev["monsterType"] != "DRAGON" {
            continue;
        }
        let kind = ev["monsterSubType"].as_str()?;
        if kind == "ELDER_DRAGON" {
            continue;
        }
        let element = kind.strip_suffix("_DRAGON")?;
        let (side, team) = match ev["killerTeamId"].as_u64()? {
            100 => (0, 100),
            200 => (1, 200),
            _ => continue,
        };
        drakes[side] += 1;
        if drakes[side] == DRAKES_FOR_SOUL {
            return Some((element.to_string(), team));
        }
    }
    Some((String::new(), 0))
}

/// One `BuildRow` per participant with a known role and complete runes/spells.
/// Never panics: unusable participants are skipped.
pub fn extract_builds(
    m: &Value,
    timeline: &Value,
    items: &HashMap<u32, ItemKind>,
) -> Vec<BuildRow> {
    let Some(match_id) = m["metadata"]["matchId"].as_str() else {
        return Vec::new();
    };
    let Some(version) = m["info"]["gameVersion"].as_str() else {
        return Vec::new();
    };
    let patch = patch_of(version);
    m["info"]["participants"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|p| extract_one(p, match_id, &patch, &m["info"], timeline, items))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ddragon::classify_items;
    use hpl_shared::{Role, Skill::*};

    fn load(name: &str) -> Value {
        let p = format!("{}/tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"));
        serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
    }

    fn items() -> HashMap<u32, ItemKind> {
        classify_items(&load("items.json"))
    }

    fn drake(kind: &str, team: u64) -> Value {
        serde_json::json!({"type": "ELITE_MONSTER_KILL", "monsterType": "DRAGON",
            "monsterSubType": kind, "killerTeamId": team})
    }

    fn game_with(events: Vec<Value>) -> Value {
        serde_json::json!({"info": {"frames": [{"events": events}]}})
    }

    #[test]
    fn the_soul_is_the_fourth_elemental_dragon_of_a_team() {
        let mut events = vec![
            drake("WATER_DRAGON", 200),
            drake("AIR_DRAGON", 100),
            drake("FIRE_DRAGON", 200),
            drake("FIRE_DRAGON", 200),
            drake("ELDER_DRAGON", 200),
        ];
        let soul = |e: &[Value]| dragon_soul(&game_with(e.to_vec()));
        assert_eq!(
            soul(&events),
            Some((String::new(), 0)),
            "three and an elder"
        );
        events.push(drake("FIRE_DRAGON", 200));
        assert_eq!(soul(&events), Some(("FIRE".into(), 200)));
        let baron = serde_json::json!({"type": "ELITE_MONSTER_KILL",
            "monsterType": "BARON_NASHOR", "killerTeamId": 100});
        assert_eq!(soul(&[baron]), Some((String::new(), 0)));
    }

    #[test]
    fn a_timeline_that_cannot_tell_is_unknown() {
        assert_eq!(dragon_soul(&serde_json::json!({})), None);
        assert_eq!(
            dragon_soul(&serde_json::json!({"info": {"frames": []}})),
            None
        );
        for missing in ["monsterSubType", "killerTeamId"] {
            let mut kill = drake("FIRE_DRAGON", 100);
            kill.as_object_mut().unwrap().remove(missing);
            assert_eq!(dragon_soul(&game_with(vec![kill])), None, "{missing}");
        }
    }

    #[test]
    fn extracts_exactly_one_build_with_expected_fields() {
        let rows = extract_builds(&load("match.json"), &load("timeline.json"), &items());
        assert_eq!(rows.len(), 1);
        let r = &rows[0];
        assert_eq!(r.match_id, "EUW1_1001");
        assert_eq!(r.patch, "26.10");
        assert_eq!(r.champion_id, 103);
        assert_eq!(r.role, Role::Mid);
        assert!(r.win);
        assert_eq!(r.primary_style_id, 8100);
        assert_eq!(r.sub_style_id, 8200);
        assert_eq!(r.perk_ids, vec![8112, 8139, 8138, 8135, 8226, 8210]);
        assert_eq!(r.shard_ids, vec![5008, 5008, 5011]);
        assert_eq!(r.spells, [4, 14]);
        assert_eq!(r.start_items, vec![1056, 2003, 2003]);
        assert_eq!(r.core_items, vec![6655, 4645, 3089]);
        assert_eq!(r.core_times_min, vec![10, 13, 20]);
        assert_eq!(r.boots, Some(3020));
        assert_eq!(r.skill_path, vec![Q, W, E, Q, Q, R, Q, E, Q, E, R]);
        assert_eq!(r.skill_max_order, Some([Q, E, W]));
    }

    #[test]
    fn extracts_match_context_and_end_of_game_figures() {
        let rows = extract_builds(&load("match.json"), &load("timeline.json"), &items());
        assert_eq!(
            rows[0].extra,
            BuildExtra {
                team_id: Some(200),
                duration_s: Some(1834),
                queue_id: Some(420),
                platform: Some("euw1".into()),
                kills: Some(7),
                deaths: Some(2),
                assists: Some(9),
                cs: Some(215),
                gold: Some(13250),
                damage: Some(24100),
                vision_score: Some(21),
                damage_taken: Some(15800),
            }
        );
    }

    #[test]
    fn duration_in_milliseconds_is_normalised_to_seconds() {
        assert_eq!(duration_s(&serde_json::json!(1834)), Some(1834));
        assert_eq!(duration_s(&serde_json::json!(1_834_567)), Some(1834));
        assert_eq!(duration_s(&serde_json::json!(null)), None);
        let mut m = load("match.json");
        m["info"]["gameDuration"] = serde_json::json!(1_834_000);
        let rows = extract_builds(&m, &load("timeline.json"), &items());
        assert_eq!(rows[0].extra.duration_s, Some(1834));
    }

    #[test]
    fn missing_figures_stay_none_without_dropping_the_row() {
        let mut m = load("match.json");
        let p = m["info"]["participants"][0].as_object_mut().unwrap();
        for k in ["kills", "teamId", "visionScore", "totalMinionsKilled"] {
            p.remove(k);
        }
        m["info"].as_object_mut().unwrap().remove("gameDuration");
        let rows = extract_builds(&m, &load("timeline.json"), &items());
        let e = &rows[0].extra;
        assert_eq!((e.kills, e.team_id, e.vision_score), (None, None, None));
        assert_eq!((e.duration_s, e.cs), (None, Some(14)));
        assert_eq!(e.deaths, Some(2));
    }

    #[test]
    fn undone_item_is_absent() {
        let rows = extract_builds(&load("match.json"), &load("timeline.json"), &items());
        assert!(!rows[0].core_items.contains(&3157));
    }

    #[test]
    fn missing_timeline_events_yield_empty_build_parts() {
        let rows = extract_builds(&load("match.json"), &serde_json::json!({}), &items());
        assert_eq!(rows.len(), 1);
        let r = &rows[0];
        assert!(r.start_items.is_empty() && r.core_items.is_empty() && r.skill_path.is_empty());
        assert_eq!(r.boots, None);
        assert_eq!(r.skill_max_order, None);
    }

    #[test]
    fn participant_missing_runes_is_skipped_without_panic() {
        let mut m = load("match.json");
        m["info"]["participants"][0]["perks"] = serde_json::json!({});
        assert!(extract_builds(&m, &load("timeline.json"), &items()).is_empty());
        assert!(
            extract_builds(&serde_json::json!(null), &serde_json::json!(null), &items()).is_empty()
        );
    }

    #[test]
    fn the_order_is_known_once_two_spells_reach_five() {
        assert_eq!(
            decided_order(&[Q, Q, Q, Q, Q, E, E, E, E, E]),
            Some([Q, E, W])
        );
        // One spell at 5: the two others are not ordered.
        assert_eq!(decided_order(&[Q, E, W, Q, Q, R, Q, E, Q, E]), None);
        assert_eq!(decided_order(&[]), None);
    }
}
