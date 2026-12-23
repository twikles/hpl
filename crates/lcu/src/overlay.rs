//! What the overlay shows: the server's build for the champion and role being
//! played, known before the game. Nothing is drawn from the game itself (Riot:
//! no conclusion drawn during gameplay, no decision dictated).

use crate::live_game::LiveGame;
use crate::static_data::StaticData;
use crate::stats_client::StatsError;
use hpl_shared::{ChampionStats, OverlayItem, OverlayState, Role, StatsErrorKind, TierRange};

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

    /// Riot: nothing drawn from the running game, no decision dictated. The
    /// overlay carries the build known before the game, and nothing else.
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
}
