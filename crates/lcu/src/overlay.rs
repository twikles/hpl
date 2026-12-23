//! What the overlay shows: the server's build for the champion and role being
//! played, known before the game, and, behind its own setting (off by
//! default), the item gold difference per lane, shown as an estimate. Nothing
//! else is drawn from the running game.

use crate::live_game::{LiveGame, LivePlayer};
use crate::static_data::StaticData;
use crate::stats_client::StatsError;
use hpl_shared::{
    ChampionStats, OverlayItem, OverlayMatchup, OverlayState, Role, StatsErrorKind, TierRange,
    ROLES,
};

/// What the overlay must show, each part with its own setting.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Wanted {
    pub build: bool,
    pub gold: bool,
    pub timers: bool,
}

/// `None` outside a game or with every setting off: nothing is read then.
pub fn wanted(build: bool, gold: bool, timers: bool, in_game: bool) -> Option<Wanted> {
    (in_game && (build || gold || timers)).then_some(Wanted {
        build,
        gold,
        timers,
    })
}

/// Item value of both players of each lane, from the items the game lists for
/// everybody: an estimate, unspent gold being unknown. A lane without a player
/// on each side is left out.
pub fn gold_matchups(game: &LiveGame, data: &StaticData) -> Vec<OverlayMatchup> {
    let side = |players: &[LivePlayer], role: Role| {
        let p = players
            .iter()
            .find(|p| Role::from_team_position(&p.position) == Some(role))?;
        let id = data.champion_id_by_key(&p.champion_key)?;
        let value = p
            .items
            .iter()
            .fold(0u32, |sum, &i| sum.saturating_add(data.item_price(i)));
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

/// The build of the champion being played, asked once: an answer, even « no
/// data », is kept; only a failure is asked again.
#[derive(Default)]
pub struct BuildMemo {
    key: Option<(u32, Option<Role>, TierRange)>,
    stats: Option<ChampionStats>,
}

impl BuildMemo {
    pub fn needs(&self, champion: u32, role: Option<Role>, tier: TierRange) -> bool {
        self.key != Some((champion, role, tier))
    }

    pub fn answer(
        &mut self,
        champion: u32,
        role: Option<Role>,
        tier: TierRange,
        answer: Result<ChampionStats, StatsError>,
    ) {
        let settled = !matches!(&answer, Err(e) if e.0 != StatsErrorKind::NoData);
        self.key = settled.then_some((champion, role, tier));
        self.stats = answer.ok();
    }

    /// The build of the last answer.
    pub fn stats(&self) -> Option<&ChampionStats> {
        self.stats.as_ref()
    }

    pub fn clear(&mut self) {
        *self = Self::default();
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
        Some(OverlayItem {
            id,
            name,
            icon,
            gold: data.item_price(id),
        })
    };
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
    OverlayState {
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
        matchups: Vec::new(),
        build_hidden: false,
        objectives: Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::live_game::LivePlayer;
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
            objectives: Vec::new(),
        }
    }

    /// The build part carries what is known before the game, and nothing else.
    #[test]
    fn the_overlay_only_carries_static_data() {
        let mut g = game(
            player("Caitlyn", &[3047]),
            ["Soraka", "Zed", "Darius", "Jinx"]
                .map(|k| player(k, &[]))
                .to_vec(),
        );
        g.my_gold = 5000;
        let v = serde_json::to_value(overlay_state(&g, &data(), None)).unwrap();
        let mut keys: Vec<&String> = v.as_object().unwrap().keys().collect();
        keys.sort();
        assert_eq!(keys, ["build", "championName", "start"]);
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

    fn pictured() -> StaticData {
        let champ = |key: &str, id: &str| json!({"key": key, "id": id, "name": id, "image": {"full": format!("{id}.png")}});
        StaticData::from_json(
            "16.1.1".into(),
            &json!({"data": {"Jinx": champ("222", "Jinx"), "Ashe": champ("22", "Ashe")}}),
            &json!([]),
            &json!({"data": {
                "1": {"name": "Petit", "gold": {"total": 300}},
                "2": {"name": "Moyen", "gold": {"total": 900}},
            }}),
            &json!({"data": {}}),
        )
    }

    #[test]
    fn a_build_is_asked_once_and_an_absence_is_remembered() {
        use hpl_shared::StatsErrorKind::{NoData, Unreachable};
        let tier = TierRange::default();
        let mut memo = BuildMemo::default();
        assert!(memo.needs(1, None, tier));
        memo.answer(1, None, tier, Err(StatsError(Unreachable)));
        assert!(memo.needs(1, None, tier), "a failure is asked again");
        memo.answer(1, None, tier, Err(StatsError(NoData)));
        assert!(!memo.needs(1, None, tier), "no data is not asked again");
        assert!(memo.stats().is_none());
        assert!(memo.needs(2, None, tier));
        memo.clear();
        assert!(memo.needs(1, None, tier));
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
    fn the_gold_difference_is_the_item_value_of_the_same_lane() {
        let lane = |key: &str, position: &str, items: &[u32]| LivePlayer {
            position: position.into(),
            ..player(key, items)
        };
        let g = game(
            lane("Jinx", "BOTTOM", &[2]),
            vec![lane("Ashe", "BOTTOM", &[1]), lane("Ashe", "TOP", &[3])],
        );
        let m = gold_matchups(&g, &pictured());
        assert_eq!(m.len(), 1, "a lane needs a player on both sides");
        assert_eq!((m[0].role, m[0].diff, m[0].mine), (Role::Adc, 600, true));
    }

    #[test]
    fn nothing_is_read_outside_a_game_or_with_both_settings_off() {
        assert_eq!(wanted(false, false, false, true), None);
        assert_eq!(wanted(true, true, false, false), None);
        let shows = |build, gold| wanted(build, gold, false, true).map(|w| (w.build, w.gold));
        assert_eq!(shows(true, false), Some((true, false)));
        assert_eq!(shows(false, true), Some((false, true)));
    }
}
