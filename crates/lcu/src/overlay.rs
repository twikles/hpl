//! What the overlay shows: the server's build for the champion and role being
//! played, known before the game, and, behind its own setting (off by
//! default), the item gold difference per lane, shown as an estimate. Nothing
//! else is drawn from the running game.

use std::collections::HashMap;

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
}

/// `None` outside a game or with both settings off: nothing is read then.
pub fn wanted(build: bool, gold: bool, in_game: bool) -> Option<Wanted> {
    (in_game && (build || gold)).then_some(Wanted { build, gold })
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

/// The build written into the client at champion select, variant and matchup
/// included, when it is the champion being played.
pub fn imported_for(imported: Option<&ChampionStats>, champion: u32) -> Option<&ChampionStats> {
    imported.filter(|s| s.champion_id == champion)
}

/// The build of the champion being played, asked once: an answer, even « no
/// data », is kept; only a failure is asked again.
#[derive(Default)]
pub struct BuildMemo {
    key: Option<(u32, Option<Role>, TierRange)>,
    stats: Option<ChampionStats>,
    /// Question en échec, nombre d'échecs de suite et tours encore à passer.
    failed: Option<(u32, Option<Role>, TierRange)>,
    failures: u32,
    skip: u32,
}

/// Tours passés au plus entre deux essais (une minute à 5 s par tour).
const MAX_SKIP: u32 = 11;

impl BuildMemo {
    /// À appeler une fois par tour : un échec est redemandé de moins en moins
    /// souvent.
    pub fn needs(&mut self, champion: u32, role: Option<Role>, tier: TierRange) -> bool {
        let asked = Some((champion, role, tier));
        if self.key == asked {
            return false;
        }
        if self.failed == asked && self.skip > 0 {
            self.skip -= 1;
            return false;
        }
        true
    }

    pub fn answer(
        &mut self,
        champion: u32,
        role: Option<Role>,
        tier: TierRange,
        answer: Result<ChampionStats, StatsError>,
    ) {
        let settled = !matches!(&answer, Err(e) if e.0 != StatsErrorKind::NoData);
        let asked = Some((champion, role, tier));
        self.key = asked.filter(|_| settled);
        self.failures = match (settled, self.failed == asked) {
            (true, _) => 0,
            (false, true) => self.failures.saturating_add(1),
            (false, false) => 1,
        };
        self.failed = asked.filter(|_| !settled);
        let doublings = self.failures.saturating_sub(1).min(8);
        self.skip = ((1 << doublings) - 1).min(MAX_SKIP);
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

/// Missed reads of the game in a row before the overlay closes.
const MAX_MISSES: u32 = 3;

/// One slow answer of a busy game does not close the window.
#[derive(Default)]
pub struct Misses(u32);

impl Misses {
    pub fn answered(&mut self) {
        self.0 = 0;
    }

    /// `true`: the game is gone.
    pub fn missed(&mut self) -> bool {
        self.0 = self.0.saturating_add(1);
        self.0 >= MAX_MISSES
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
        ..OverlayState::default()
    }
}

/// Adds what the detailed panel shows: the build's runes, spells and skill
/// order. All of it is known before the game; nothing follows the game.
pub fn add_details(view: &mut OverlayState, data: &StaticData, stats: &ChampionStats) {
    let mut labels = data.labels_for(stats.champion_id, Some(stats));
    labels.rune_icons.extend(data.shard_icons());
    let tile = |id: u32, names: &HashMap<u32, String>, icons: &HashMap<u32, String>| {
        Some(OverlayItem {
            id,
            name: names.get(&id)?.clone(),
            icon: icons.get(&id)?.clone(),
            gold: 0,
        })
    };
    let runes = &stats.runes.value;
    view.runes = runes
        .perk_ids
        .iter()
        .chain(&runes.shard_ids)
        .filter_map(|&id| tile(id, &labels.rune_names, &labels.rune_icons))
        .collect();
    view.spells = stats
        .spells
        .value
        .iter()
        .filter_map(|&id| tile(id, &labels.spell_names, &labels.spell_icons))
        .collect();
    view.skill_order = stats.skill_max_order.to_vec();
    view.skill_path = stats.skill_path.value.clone();
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::live_game::LivePlayer;
    use hpl_shared::Skill;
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

    /// The static panel: the runes, spells and skill order of the pre-game build.
    #[test]
    fn the_detailed_panel_adds_runes_spells_and_skill_order() {
        let data = StaticData::from_json(
            "16.1.1".into(),
            &json!({"data": {}}),
            &json!([{"id": 8100, "key": "Domination", "name": "Domination", "icon": "d.png",
                "slots": [{"runes": [{"id": 8112, "name": "Électrocution", "icon": "e.png"}]}]}]),
            &json!({"data": {}}),
            &json!({"data": {"SummonerFlash": {"key": "4", "name": "Saut éclair",
                "image": {"full": "SummonerFlash.png"}}}}),
        );
        let stats: ChampionStats = serde_json::from_value(json!({
            "championId": 238, "role": "mid", "patch": "16.1", "fromPreviousPatch": false,
            "lowData": false, "games": 100, "winRate": 0.5, "pickRate": 0.1, "banRate": 0.0,
            "runes": {"value": {"primaryStyleId": 8100, "subStyleId": 8200,
                "perkIds": [8112, 9999], "shardIds": [5008]}, "games": 80, "winRate": 0.5},
            "spells": {"value": [4, 77], "games": 90, "winRate": 0.5},
            "startItems": {"value": [], "games": 0, "winRate": 0.0},
            "coreItems": {"value": [], "games": 0, "winRate": 0.0},
            "coreTimingsMin": [], "boots": null,
            "skillPath": {"value": ["Q", "W", "E"], "games": 50, "winRate": 0.5},
            "skillMaxOrder": ["Q", "E", "W"]
        }))
        .unwrap();
        let mut view = OverlayState::default();
        add_details(&mut view, &data, &stats);
        let names = |l: &[OverlayItem]| l.iter().map(|i| i.name.clone()).collect::<Vec<_>>();
        // What Data Dragon does not know is left out; shards have their own art.
        assert_eq!(names(&view.runes), ["Électrocution", "Force adaptative"]);
        assert_eq!(names(&view.spells), ["Saut éclair"]);
        assert!(view.runes[0].icon.ends_with("e.png"));
        assert_eq!(view.skill_order, [Skill::Q, Skill::E, Skill::W]);
        assert_eq!(view.skill_path, [Skill::Q, Skill::W, Skill::E]);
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
        assert_eq!(wanted(false, false, true), None);
        assert_eq!(wanted(true, true, false), None);
        let shows = |build, gold| wanted(build, gold, true).map(|w| (w.build, w.gold));
        assert_eq!(shows(true, false), Some((true, false)));
        assert_eq!(shows(false, true), Some((false, true)));
    }
}

#[cfg(test)]
mod imported_tests {
    use super::*;

    #[test]
    fn the_imported_build_is_shown_for_its_champion_only() {
        let stats: ChampionStats =
            serde_json::from_str(include_str!("../tests/fixtures/build.json")).unwrap();
        let id = stats.champion_id;
        assert_eq!(imported_for(Some(&stats), id), Some(&stats));
        assert_eq!(imported_for(Some(&stats), id + 1), None);
        assert_eq!(imported_for(None, id), None);
    }
}

#[cfg(test)]
mod retry_tests {
    use super::*;

    #[test]
    fn an_absent_server_is_asked_less_and_less_often() {
        let tier = TierRange::from(hpl_shared::Bracket::Gold);
        let mut memo = BuildMemo::default();
        let mut asked = Vec::new();
        for tick in 0..60 {
            if memo.needs(1, None, tier) {
                asked.push(tick);
                memo.answer(1, None, tier, Err(StatsError(StatsErrorKind::Unreachable)));
            }
        }
        assert_eq!(asked, [0, 1, 3, 7, 15, 27, 39, 51]);
        // Another champion is asked at once.
        assert!(memo.needs(2, None, tier));
    }

    #[test]
    fn the_overlay_closes_after_three_missed_reads_only() {
        let mut reads = Misses::default();
        assert!(!reads.missed());
        assert!(!reads.missed());
        reads.answered();
        assert!(!reads.missed());
        assert!(!reads.missed());
        assert!(reads.missed());
    }
}
