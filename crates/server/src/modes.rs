//! Reads one ARAM or Flex game into what is counted: champion, role, result,
//! pentas and choices. No player identifier is read.

use std::collections::HashMap;

use hpl_shared::{GameMode, Role};
use serde_json::Value;

use crate::crawler::extract::duration_s;
use crate::ddragon::{patch_of, ItemKind};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModePlayer {
    pub champion_id: u32,
    /// `None` in ARAM.
    pub role: Option<Role>,
    pub win: bool,
    pub pentas: u32,
    /// Completed items held at the end, each once.
    pub items: Vec<u32>,
    pub keystone: Option<u32>,
    /// Lowest id first.
    pub spells: Option<(u32, u32)>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModeMatch {
    pub patch: String,
    /// Epoch ms.
    pub created: i64,
    /// `None` when the game is left out: another queue, a patch not kept or a
    /// remake.
    pub players: Option<Vec<ModePlayer>>,
}

/// Games shorter than this are remakes.
const MIN_DURATION_S: u32 = 300;

pub fn read_match(
    m: &Value,
    mode: GameMode,
    allowed: &[String],
    items: &HashMap<u32, ItemKind>,
) -> ModeMatch {
    let info = &m["info"];
    let patch = patch_of(info["gameVersion"].as_str().unwrap_or_default());
    let participants = info["participants"].as_array();
    let played = info["queueId"].as_u64() == Some(u64::from(mode.queue_id()))
        && allowed.contains(&patch)
        && duration_s(&info["gameDuration"]).is_some_and(|d| d >= MIN_DURATION_S)
        && !participants.is_some_and(|ps| {
            ps.iter()
                .any(|p| p["gameEndedInEarlySurrender"].as_bool() == Some(true))
        });
    let players = participants.filter(|_| played).map(|ps| {
        ps.iter()
            .filter_map(|p| read_player(p, mode, items))
            .collect()
    });
    ModeMatch {
        patch,
        created: info["gameCreation"].as_i64().unwrap_or(0),
        players,
    }
}

fn number(v: &Value) -> Option<u32> {
    v.as_u64()
        .and_then(|n| u32::try_from(n).ok())
        .filter(|n| *n > 0)
}

/// `None` without a champion, a result or, in Flex, a role.
fn read_player(p: &Value, mode: GameMode, items: &HashMap<u32, ItemKind>) -> Option<ModePlayer> {
    let role = match mode {
        GameMode::Aram => None,
        GameMode::Flex => Some(Role::from_team_position(p["teamPosition"].as_str()?)?),
    };
    let mut held: Vec<u32> = (0..6)
        .filter_map(|i| number(&p[format!("item{i}")]))
        .filter(|id| {
            matches!(
                items.get(id),
                Some(ItemKind::Legendary) | Some(ItemKind::Boots)
            )
        })
        .collect();
    held.sort_unstable();
    held.dedup();
    let spells = number(&p["summoner1Id"]).zip(number(&p["summoner2Id"]));
    Some(ModePlayer {
        champion_id: number(&p["championId"])?,
        role,
        win: p["win"].as_bool()?,
        pentas: number(&p["pentaKills"]).unwrap_or(0),
        items: held,
        keystone: number(&p["perks"]["styles"][0]["selections"][0]["perk"]),
        spells: spells.map(|(a, b)| (a.min(b), a.max(b))),
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use serde_json::json;

    use super::*;

    /// The solo fixture turned into a game of `queue`.
    pub(crate) fn game(queue: u32) -> Value {
        let mut m: Value =
            serde_json::from_str(include_str!("../tests/fixtures/match_full.json")).unwrap();
        m["info"]["queueId"] = json!(queue);
        m["info"]["gameVersion"] = json!("26.10.1.1");
        m
    }

    fn items() -> HashMap<u32, ItemKind> {
        HashMap::from([(3020, ItemKind::Boots), (6655, ItemKind::Legendary)])
    }

    fn allowed() -> Vec<String> {
        vec!["26.10".into(), "26.9".into()]
    }

    #[test]
    fn aram_has_no_role_and_keeps_only_completed_items() {
        let mut m = game(450);
        let p = &mut m["info"]["participants"][0];
        for (slot, item) in [6655, 1052, 3020, 6655, 0, 0, 3340].iter().enumerate() {
            p[format!("item{slot}")] = json!(item);
        }
        p["summoner1Id"] = json!(32);
        p["summoner2Id"] = json!(4);
        p["pentaKills"] = json!(1);
        p["perks"]["styles"][0]["selections"][0]["perk"] = json!(8112);
        let read = read_match(&m, GameMode::Aram, &allowed(), &items());
        assert_eq!(read.patch, "26.10");
        assert!(read.created > 0);
        let players = read.players.unwrap();
        assert_eq!(players.len(), 10);
        let first = &players[0];
        assert_eq!(first.role, None);
        assert_eq!(first.items, [3020, 6655]);
        assert_eq!(first.spells, Some((4, 32)));
        assert_eq!(first.keystone, Some(8112));
        assert_eq!(first.pentas, 1);
    }

    #[test]
    fn flex_keeps_the_role() {
        let read = read_match(&game(440), GameMode::Flex, &allowed(), &items());
        assert!(read.players.unwrap().iter().all(|p| p.role.is_some()));
    }

    #[test]
    fn other_queues_old_patches_and_remakes_are_left_out() {
        let kept = |m: &Value| read_match(m, GameMode::Aram, &allowed(), &items()).players;
        // Arena and the ARAM with augments are not in the allow list.
        for queue in [420, 440, 1700, 1750, 2400] {
            assert!(kept(&game(queue)).is_none(), "{queue}");
        }
        let mut old = game(450);
        old["info"]["gameVersion"] = json!("26.8.1.1");
        assert!(kept(&old).is_none());
        let mut short = game(450);
        short["info"]["gameDuration"] = json!(299);
        assert!(kept(&short).is_none());
        let mut remake = game(450);
        remake["info"]["participants"][3]["gameEndedInEarlySurrender"] = json!(true);
        assert!(kept(&remake).is_none());
        assert!(kept(&game(450)).is_some());
    }
}
