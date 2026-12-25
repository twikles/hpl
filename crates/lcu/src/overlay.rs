//! What the overlay shows: the server's build for the champion and role being
//! played, known before the game, and, behind its own setting (off by
//! default), the item gold difference per lane, shown as an estimate. Nothing
//! else is drawn from the running game.

use crate::live_game::{LiveGame, LivePlayer};
use crate::static_data::StaticData;
use crate::stats_client::StatsError;
use hpl_shared::{
    Ability, ChampionDetails, ChampionStats, OverlayItem, OverlayMatchup, OverlaySkill,
    OverlayState, Role, StatsErrorKind, TierRange, ROLES,
};

/// Under these games or this share a choice says nothing (same thresholds as
/// the champion page, `enough.ts`).
const THIN_GAMES: u32 = 10;
const RARE_SHARE: f64 = 0.02;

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

/// What is known of the champion being played, asked once: an answer, even « no
/// data », is kept; only a failure is asked again.
pub struct BuildMemo<T = ChampionStats> {
    key: Option<(u32, Option<Role>, TierRange)>,
    value: Option<T>,
    /// Question en échec, nombre d'échecs de suite et tours encore à passer.
    failed: Option<(u32, Option<Role>, TierRange)>,
    failures: u32,
    skip: u32,
}

/// Tours passés au plus entre deux essais (une minute à 5 s par tour).
const MAX_SKIP: u32 = 11;

impl<T> Default for BuildMemo<T> {
    fn default() -> Self {
        Self {
            key: None,
            value: None,
            failed: None,
            failures: 0,
            skip: 0,
        }
    }
}

impl<T> BuildMemo<T> {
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

    /// Keeps an answer; `settled` is false for a failure worth asking again.
    pub fn keep(
        &mut self,
        champion: u32,
        role: Option<Role>,
        tier: TierRange,
        value: Option<T>,
        settled: bool,
    ) {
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
        self.value = value;
    }

    /// What the last answer gave.
    pub fn value(&self) -> Option<&T> {
        self.value.as_ref()
    }

    pub fn clear(&mut self) {
        *self = Self::default();
    }
}

impl BuildMemo {
    pub fn answer(
        &mut self,
        champion: u32,
        role: Option<Role>,
        tier: TierRange,
        answer: Result<ChampionStats, StatsError>,
    ) {
        let settled = !matches!(&answer, Err(e) if e.0 != StatsErrorKind::NoData);
        self.keep(champion, role, tier, answer.ok(), settled);
    }

    /// The build of the last answer.
    pub fn stats(&self) -> Option<&ChampionStats> {
        self.value()
    }
}

/// `true` when `view` differs from what was last sent, which it then replaces.
pub fn remember(latest: &mut Option<OverlayState>, view: &OverlayState) -> bool {
    if latest.as_ref() == Some(view) {
        return false;
    }
    *latest = Some(view.clone());
    true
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
fn item(data: &StaticData, id: u32) -> Option<OverlayItem> {
    let (name, icon) = data.item(id)?;
    Some(OverlayItem {
        id,
        name,
        icon,
        gold: data.item_price(id),
    })
}

fn items(data: &StaticData, ids: &[u32]) -> Vec<OverlayItem> {
    ids.iter().filter_map(|&id| item(data, id)).collect()
}

/// The panel of the pre-game build. Of the running game only the champion being
/// played is read: nothing here depends on level, gold, items or opponents.
pub fn overlay_state(
    game: &LiveGame,
    data: &StaticData,
    stats: Option<&ChampionStats>,
) -> OverlayState {
    let mut view = OverlayState {
        champion_name: data
            .champion_id_by_key(&game.me.champion_key)
            .map(|id| data.champion_name(id))
            .unwrap_or_else(|| game.me.champion_key.clone()),
        ..OverlayState::default()
    };
    let Some(stats) = stats else {
        return view;
    };
    view.start = items(data, &stats.start_items.value);
    view.build = items(data, &stats.core_items.value);
    view.boots = stats.boots.as_ref().and_then(|b| item(data, b.value));
    view.skill_order = stats
        .skill_max_order
        .iter()
        .map(|&key| OverlaySkill { key, icon: None })
        .collect();
    view.skill_path = stats.skill_path.value.clone();
    view
}

/// Adds the fourth and fifth item, the most played of each in the champion's
/// build tables, all gathered before the game.
pub fn add_late_items(
    view: &mut OverlayState,
    data: &StaticData,
    stats: &ChampionStats,
    details: &ChampionDetails,
) {
    let games = f64::from(details.games);
    let mut taken = stats.core_items.value.clone();
    view.late.clear();
    for slot in [3, 4] {
        let choice = details
            .item_slots
            .get(slot)
            .into_iter()
            .flatten()
            .filter(|r| r.games >= THIN_GAMES && f64::from(r.games) >= games * RARE_SHARE)
            .filter(|r| !taken.contains(&r.value))
            .find_map(|r| item(data, r.value));
        // The fifth item only makes sense after a fourth.
        let Some(choice) = choice else {
            break;
        };
        taken.push(choice.id);
        view.late.push(choice);
    }
}

/// Puts the champion's spell icons on the skill order; without them the
/// letters stand alone.
pub fn add_icons(view: &mut OverlayState, kit: &[Ability]) {
    for skill in &mut view.skill_order {
        let key = format!("{:?}", skill.key);
        skill.icon = kit.iter().find(|a| a.key == key).map(|a| a.image.clone());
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

#[cfg(test)]
mod panel_tests {
    use super::*;
    use crate::live_game::LivePlayer;
    use hpl_shared::{Ability, ChampionDetails, Skill};
    use serde_json::{json, Value};

    fn data() -> StaticData {
        let items: serde_json::Map<String, Value> = (1..=20)
            .map(|id| (id.to_string(), json!({"name": format!("Objet {id}")})))
            .collect();
        StaticData::from_json(
            "16.1.1".into(),
            &json!({"data": {
                "Ahri": {"key": "103", "id": "Ahri", "name": "Ahri"},
                "Zed": {"key": "238", "id": "Zed", "name": "Zed"},
                "Jinx": {"key": "222", "id": "Jinx", "name": "Jinx"},
            }}),
            &json!([]),
            &json!({ "data": items }),
            &json!({"data": {}}),
        )
    }

    fn stats() -> ChampionStats {
        let rated = |v: Value| json!({"value": v, "games": 80, "winRate": 0.5});
        let page =
            json!({"primaryStyleId": 8100, "subStyleId": 8200, "perkIds": [], "shardIds": []});
        let option =
            |core: [u32; 3]| json!({"runes": page, "core": core, "games": 40, "winRate": 0.5});
        serde_json::from_value(json!({
            "championId": 103, "role": "mid", "patch": "16.1", "fromPreviousPatch": false,
            "lowData": false, "games": 200, "winRate": 0.5, "pickRate": 0.1, "banRate": 0.0,
            "runes": rated(page.clone()),
            "spells": rated(json!([4, 14])),
            "startItems": rated(json!([1, 2])),
            "coreItems": rated(json!([3, 4, 5])),
            "coreTimingsMin": [],
            "boots": rated(json!(6)),
            "skillPath": rated(json!(["Q", "W", "E", "Q", "Q", "R", "Q", "E", "Q", "E", "R"])),
            "skillMaxOrder": ["Q", "E", "W"],
            "builds": [option([3, 4, 5]), option([7, 8, 9]), option([5, 4, 3]), option([10, 11, 12]), option([13, 14, 15])],
        }))
        .unwrap()
    }

    fn details() -> ChampionDetails {
        let row = |id: u32, games: u32| json!({"value": id, "games": games, "winRate": 0.5});
        serde_json::from_value(json!({
            "championId": 103, "role": "mid", "patch": "16.1", "bracket": "GOLD", "games": 1000,
            "perks": [], "shards": [], "spells": [], "skillOrders": [], "startItems": [],
            "itemPairs": [], "itemTriples": [], "byDuration": [], "daily": [],
            "boots": [row(6, 600), row(16, 200), row(17, 100), row(18, 90), row(19, 3)],
            "itemSlots": [
                [], [], [],
                // A core item, a thin sample and a rare one are not offered.
                [row(3, 500), row(7, 300), row(8, 9), row(9, 15), row(10, 100), row(11, 50), row(12, 40)],
                [row(13, 60), row(99, 50)],
            ],
        }))
        .unwrap()
    }

    fn game() -> LiveGame {
        let player = |key: &str, items: &[u32]| LivePlayer {
            champion_key: key.into(),
            position: "MIDDLE".into(),
            items: items.to_vec(),
        };
        let me = player("Ahri", &[]);
        LiveGame {
            allies: vec![me.clone()],
            me,
            enemies: vec![player("Zed", &[])],
            my_gold: 0,
            my_level: 1,
            my_ranks: [0; 4],
        }
    }

    fn panel(game: &LiveGame) -> OverlayState {
        let (data, stats) = (data(), stats());
        let mut view = overlay_state(game, &data, Some(&stats));
        add_late_items(&mut view, &data, &stats, &details());
        view
    }

    fn ids(items: &[OverlayItem]) -> Vec<u32> {
        items.iter().map(|i| i.id).collect()
    }

    /// The Riot guard: level, gold, ranks, items and opponents change nothing.
    #[test]
    fn the_panel_never_follows_the_game() {
        let before = panel(&game());
        let mut later = game();
        later.my_level = 16;
        later.my_gold = 9000;
        later.my_ranks = [5, 3, 1, 2];
        later.me.items = vec![3, 4, 6, 13];
        later.allies = vec![later.me.clone()];
        later.enemies = vec![LivePlayer {
            champion_key: "Jinx".into(),
            position: "BOTTOM".into(),
            items: vec![7, 8, 9],
        }];
        assert_eq!(panel(&later), before);
    }

    #[test]
    fn one_choice_per_slot_the_most_played() {
        let view = panel(&game());
        assert_eq!(ids(&view.start), [1, 2]);
        assert_eq!(view.boots.map(|b| b.id), Some(6));
        assert_eq!(ids(&view.build), [3, 4, 5]);
        // Core items, thin samples, rare ones and unknown items are left out.
        assert_eq!(ids(&view.late), [7, 13]);
        let without = overlay_state(&game(), &data(), Some(&stats()));
        assert!(without.late.is_empty());
    }

    #[test]
    fn the_fifth_item_is_never_the_fourth() {
        let (data, stats) = (data(), stats());
        let mut tables = details();
        tables.item_slots[4] = tables.item_slots[3].clone();
        let mut view = overlay_state(&game(), &data, Some(&stats));
        add_late_items(&mut view, &data, &stats, &tables);
        assert_eq!(ids(&view.late), [7, 10]);
    }

    #[test]
    fn the_skill_order_gets_its_icons_and_the_path_stays() {
        let mut view = panel(&game());
        assert_eq!(view.skill_path.len(), 11);
        let ability = |key: &str| Ability {
            key: key.into(),
            name: String::new(),
            description: String::new(),
            image: format!("{key}.png"),
        };
        add_icons(&mut view, &[ability("P"), ability("Q"), ability("W")]);
        let order: Vec<(Skill, Option<&str>)> = view
            .skill_order
            .iter()
            .map(|s| (s.key, s.icon.as_deref()))
            .collect();
        assert_eq!(
            order,
            [
                (Skill::Q, Some("Q.png")),
                (Skill::E, None),
                (Skill::W, Some("W.png"))
            ]
        );
    }

    #[test]
    fn the_same_content_is_not_sent_again() {
        let mut latest = None;
        let view = panel(&game());
        assert!(remember(&mut latest, &view));
        assert!(!remember(&mut latest, &view));
        let other = OverlayState {
            solid: true,
            ..view.clone()
        };
        assert!(remember(&mut latest, &other));
        assert_eq!(latest, Some(other));
    }
}
