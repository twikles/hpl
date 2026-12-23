//! What the overlay shows. Pure: build from the server's stats, counters from
//! simple rules on the enemy champions (a guide, not a computed optimum).

use crate::live_game::{LiveGame, LivePlayer};
use crate::static_data::StaticData;
use hpl_shared::complete_skill_path;
use hpl_shared::{
    ChampionStats, OverlayCounter, OverlayItem, OverlayMatchup, OverlayState, Role, ROLES,
};
use hpl_shared::{OverlaySkills, Skill};

/// Champions whose healing is a large part of their kit.
const HEALERS: [&str; 12] = [
    "Aatrox",
    "Briar",
    "DrMundo",
    "Fiddlesticks",
    "Illaoi",
    "Sona",
    "Soraka",
    "Swain",
    "Sylas",
    "Vladimir",
    "Warwick",
    "Yuumi",
];
/// Champions with a lot of hard crowd control.
const CONTROLLERS: [&str; 14] = [
    "Alistar",
    "Amumu",
    "Ashe",
    "Leona",
    "Lissandra",
    "Malzahar",
    "Maokai",
    "Morgana",
    "Nautilus",
    "Rell",
    "Sejuani",
    "Skarner",
    "Thresh",
    "Zac",
];
const MAX_COUNTERS: usize = 5;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Kind {
    Physical,
    Magic,
    Tank,
}

fn kind(data: &StaticData, p: &LivePlayer) -> Option<Kind> {
    let profile = data.champion_profile(data.champion_id_by_key(&p.champion_key)?)?;
    Some(if profile.tags.first().is_some_and(|t| t == "Tank") {
        Kind::Tank
    } else if profile.magic > profile.attack {
        Kind::Magic
    } else {
        Kind::Physical
    })
}

/// `(item id, reason)`, most important first.
fn counter_ids(game: &LiveGame, data: &StaticData) -> Vec<(u32, String)> {
    let mine = kind(data, &game.me).unwrap_or(Kind::Physical);
    let count = |f: &dyn Fn(&LivePlayer) -> bool| game.enemies.iter().filter(|p| f(p)).count();
    let listed = |list: &[&str], p: &LivePlayer| {
        list.iter().any(|k| k.eq_ignore_ascii_case(&p.champion_key))
    };
    let healers = count(&|p| listed(&HEALERS, p));
    let physical = count(&|p| kind(data, p) == Some(Kind::Physical));
    let magic = count(&|p| kind(data, p) == Some(Kind::Magic));
    let tanks = count(&|p| kind(data, p) == Some(Kind::Tank));
    let control = count(&|p| listed(&CONTROLLERS, p));
    let by = |physical_id, magic_id, tank_id| match mine {
        Kind::Physical => physical_id,
        Kind::Magic => magic_id,
        Kind::Tank => tank_id,
    };

    let mut out = Vec::new();
    if healers > 0 {
        out.push((
            by(3033, 3165, 3075),
            format!("Anti-soin : {healers} soigneur(s) en face"),
        ));
    }
    if tanks >= 2 && mine != Kind::Tank {
        out.push((
            by(3036, 3135, 0),
            format!("Pénétration : {tanks} tanks en face"),
        ));
    }
    if physical >= 3 {
        let reason = format!("{physical} adversaires physiques");
        out.push((by(6333, 3157, 3143), reason.clone()));
        out.push((3047, reason));
    }
    if magic >= 3 {
        let reason = format!("{magic} adversaires magiques");
        out.push((by(3156, 3102, 4401), reason.clone()));
        out.push((3111, reason));
    }
    if control >= 2 {
        out.push((
            3111,
            format!("Ténacité : {control} champions à gros contrôles"),
        ));
    }
    out
}

/// Item value per lane, for the lanes where both teams have a player.
fn matchups(game: &LiveGame, data: &StaticData) -> Vec<OverlayMatchup> {
    let side = |players: &[LivePlayer], role: Role| {
        let p = players
            .iter()
            .find(|p| Role::from_team_position(&p.position) == Some(role))?;
        let id = data.champion_id_by_key(&p.champion_key)?;
        let value: u32 = p.items.iter().map(|&i| data.item_price(i)).sum();
        Some((
            data.champion_name(id),
            data.champion_image(id)?,
            i32::try_from(value).unwrap_or(i32::MAX),
        ))
    };
    ROLES
        .into_iter()
        .filter_map(|role| {
            let (ally_name, ally_icon, ally) = side(&game.allies, role)?;
            let (enemy_name, enemy_icon, enemy) = side(&game.enemies, role)?;
            Some(OverlayMatchup {
                role,
                ally_name,
                ally_icon,
                enemy_name,
                enemy_icon,
                diff: ally.saturating_sub(enemy),
                mine: Role::from_team_position(&game.me.position) == Some(role),
            })
        })
        .collect()
}

/// The first skill of the recommended path that is behind what was taken: it
/// stays right after a point was spent differently.
fn next_skill(path: &[Skill], ranks: [u32; 4]) -> Option<Skill> {
    let mut seen = [0u32; 4];
    path.iter().copied().find(|&s| {
        let i = s as usize;
        seen[i] += 1;
        seen[i] > ranks[i]
    })
}

fn skills(game: &LiveGame, stats: &ChampionStats) -> OverlaySkills {
    let path = complete_skill_path(&stats.skill_path.value, stats.skill_max_order);
    let spent: u32 = game.my_ranks.iter().sum();
    let next = (spent < 18)
        .then(|| next_skill(&path, game.my_ranks))
        .flatten();
    OverlaySkills {
        max_order: stats.skill_max_order,
        next,
        ready: next.is_some() && spent < game.my_level,
    }
}

/// Items Data Dragon does not know are left out.
pub fn overlay_state(
    game: &LiveGame,
    data: &StaticData,
    stats: Option<&ChampionStats>,
) -> OverlayState {
    let item = |id: u32| {
        let (name, icon) = data.item(id)?;
        let owned = game.me.items.contains(&id);
        Some(OverlayItem {
            id,
            name,
            icon,
            gold: data.item_price(id),
            owned,
        })
    };
    let mut counters: Vec<OverlayCounter> = Vec::new();
    for (id, reason) in counter_ids(game, data) {
        if counters.len() < MAX_COUNTERS && counters.iter().all(|c| c.item.id != id) {
            if let Some(item) = item(id) {
                counters.push(OverlayCounter { item, reason });
            }
        }
    }
    let build: Vec<OverlayItem> = stats
        .map(|s| {
            s.boots
                .iter()
                .map(|b| b.value)
                .chain(s.core_items.value.iter().copied())
                .filter_map(item)
                .collect()
        })
        .unwrap_or_default();
    let missing_gold = build.iter().find(|i| !i.owned && i.gold > 0).map(|i| {
        data.item_cost_left(i.id, &game.me.items)
            .saturating_sub(game.my_gold)
    });
    OverlayState {
        missing_gold,
        skills: stats.map(|s| skills(game, s)),
        matchups: matchups(game, data),
        champion_name: data
            .champion_id_by_key(&game.me.champion_key)
            .map(|id| data.champion_name(id))
            .unwrap_or_else(|| game.me.champion_key.clone()),
        start: stats
            .map(|s| {
                s.start_items
                    .value
                    .iter()
                    .filter_map(|id| item(*id))
                    .collect()
            })
            .unwrap_or_default(),
        build,
        counters,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn data() -> StaticData {
        let champ = |key: &str, id: &str, tag: &str, attack: u8, magic: u8| {
            json!({"key": key, "id": id, "name": id, "tags": [tag],
                "info": {"attack": attack, "magic": magic}})
        };
        let item: serde_json::Map<String, Value> = [3033, 3165, 3075, 3047, 3111, 3143, 6333]
            .iter()
            .map(|id| (id.to_string(), json!({"name": format!("Objet {id}")})))
            .collect();
        StaticData::from_json(
            "16.1.1".into(),
            &json!({"data": {
                "Caitlyn": champ("51", "Caitlyn", "Marksman", 8, 2),
                "Soraka": champ("16", "Soraka", "Support", 2, 7),
                "Zed": champ("238", "Zed", "Assassin", 9, 1),
                "Darius": champ("122", "Darius", "Fighter", 9, 1),
                "Jinx": champ("222", "Jinx", "Marksman", 9, 2),
            }}),
            &json!([]),
            &json!({ "data": item }),
            &json!({"data": {}}),
        )
    }

    fn player(key: &str, items: &[u32]) -> LivePlayer {
        LivePlayer {
            champion_key: key.into(),
            position: String::new(),
            items: items.to_vec(),
        }
    }

    fn game(me: LivePlayer, enemies: Vec<LivePlayer>) -> LiveGame {
        LiveGame {
            allies: vec![me.clone()],
            me,
            enemies,
            my_gold: 0,
            my_level: 1,
            my_ranks: [0; 4],
        }
    }

    #[test]
    fn counters_healing_then_physical_damage_and_marks_owned_items() {
        let game = game(
            player("Caitlyn", &[3047]),
            ["Soraka", "Zed", "Darius", "Jinx"]
                .map(|k| player(k, &[]))
                .to_vec(),
        );
        let o = overlay_state(&game, &data(), None);
        let ids: Vec<u32> = o.counters.iter().map(|c| c.item.id).collect();
        assert_eq!(ids, [3033, 6333, 3047]);
        assert!(o.counters[2].item.owned && !o.counters[0].item.owned);
        assert!(o.build.is_empty());
    }

    #[test]
    fn no_counter_without_a_threat_or_without_item_data() {
        let game = game(player("Caitlyn", &[]), vec![player("Jinx", &[])]);
        assert!(overlay_state(&game, &data(), None).counters.is_empty());
        let empty = StaticData::default();
        assert!(overlay_state(&game, &empty, None).counters.is_empty());
    }

    fn priced() -> StaticData {
        let champ = |key: &str, id: &str| json!({"key": key, "id": id, "name": id});
        StaticData::from_json(
            "16.1.1".into(),
            &json!({"data": {"Jinx": champ("222", "Jinx"), "Ashe": champ("22", "Ashe")}}),
            &json!([]),
            &json!({"data": {
                "1": {"name": "Petit", "gold": {"total": 300}},
                "2": {"name": "Moyen", "gold": {"total": 900}, "from": ["1", "1"]},
                "3": {"name": "Grand", "gold": {"total": 3000}, "from": ["2"]},
            }}),
            &json!({"data": {}}),
        )
    }

    #[test]
    fn owned_components_are_deducted_once() {
        let d = priced();
        assert_eq!(d.item_cost_left(3, &[]), 3000);
        assert_eq!(d.item_cost_left(3, &[2]), 2100);
        assert_eq!(d.item_cost_left(3, &[1]), 2700);
        assert_eq!(d.item_cost_left(2, &[1, 1, 1]), 300);
    }

    #[test]
    fn matchup_difference_is_the_item_value_of_the_same_lane() {
        let lane = |key: &str, items: &[u32]| LivePlayer {
            position: "BOTTOM".into(),
            ..player(key, items)
        };
        let g = game(lane("Jinx", &[2]), vec![lane("Ashe", &[1])]);
        let m = overlay_state(&g, &priced(), None).matchups;
        assert_eq!(m.len(), 1);
        assert_eq!((m[0].diff, m[0].mine), (600, true));
    }

    #[test]
    fn next_skill_follows_the_path_even_after_a_different_choice() {
        use Skill::{E, Q, W};
        let path = [Q, W, E, Q, Q];
        assert_eq!(next_skill(&path, [0, 0, 0, 0]), Some(Q));
        assert_eq!(next_skill(&path, [1, 1, 0, 0]), Some(E));
        // W taken twice instead of Q twice: Q is what is missing.
        assert_eq!(next_skill(&path, [1, 2, 1, 0]), Some(Q));
    }
}
