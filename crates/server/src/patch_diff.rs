//! Difference between two Data Dragon versions: base stats of champions and
//! items added, removed or changed. Pure functions over `champion.json` and
//! `item.json`; no patch-note text is read or kept.

use std::collections::{BTreeMap, BTreeSet};

use hpl_shared::{ChampionChange, ItemChange, ItemChangeKind, StatChange};
use serde_json::Value;

const EPSILON: f64 = 1e-9;

fn numbers(v: &Value) -> BTreeMap<String, f64> {
    v.as_object()
        .into_iter()
        .flatten()
        .filter_map(|(k, v)| Some((k.clone(), v.as_f64()?)))
        .collect()
}

/// Stats present on either side whose value differs (a missing stat is 0).
fn stat_changes(before: &BTreeMap<String, f64>, after: &BTreeMap<String, f64>) -> Vec<StatChange> {
    let keys: BTreeSet<&String> = before.keys().chain(after.keys()).collect();
    keys.into_iter()
        .filter_map(|k| {
            let (b, a) = (
                before.get(k).copied().unwrap_or(0.0),
                after.get(k).copied().unwrap_or(0.0),
            );
            ((b - a).abs() > EPSILON).then(|| StatChange {
                stat: k.clone(),
                before: b,
                after: a,
            })
        })
        .collect()
}

/// Champions whose base stats differ, sorted by name. New champions are not
/// listed (they have no "before").
pub fn diff_champions(previous: &Value, current: &Value) -> Vec<ChampionChange> {
    let (Some(prev), Some(cur)) = (previous["data"].as_object(), current["data"].as_object())
    else {
        return Vec::new();
    };
    let mut out: Vec<ChampionChange> = cur
        .iter()
        .filter_map(|(id, c)| {
            let p = prev.get(id)?;
            let stats = stat_changes(&numbers(&p["stats"]), &numbers(&c["stats"]));
            if stats.is_empty() {
                return None;
            }
            Some(ChampionChange {
                champion_id: c["key"].as_str().and_then(|k| k.parse().ok())?,
                name: c["name"].as_str().unwrap_or(id).to_string(),
                stats,
            })
        })
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

fn on_rift(item: &Value) -> bool {
    item["maps"]["11"].as_bool() == Some(true)
}

fn gold(item: &Value) -> Option<u32> {
    item["gold"]["total"]
        .as_u64()
        .and_then(|g| u32::try_from(g).ok())
}

/// Summoner's Rift items added, removed, or whose cost or stats changed,
/// sorted by id.
pub fn diff_items(previous: &Value, current: &Value) -> Vec<ItemChange> {
    let (Some(prev), Some(cur)) = (previous["data"].as_object(), current["data"].as_object())
    else {
        return Vec::new();
    };
    let ids: BTreeSet<u32> = prev
        .keys()
        .chain(cur.keys())
        .filter_map(|k| k.parse().ok())
        .collect();
    ids.into_iter()
        .filter_map(|id| {
            let key = id.to_string();
            let p = prev.get(&key).filter(|i| on_rift(i));
            let c = cur.get(&key).filter(|i| on_rift(i));
            let name = |i: &Value| i["name"].as_str().unwrap_or_default().to_string();
            match (p, c) {
                (None, None) => None,
                (None, Some(c)) => Some(ItemChange {
                    item_id: id,
                    name: name(c),
                    kind: ItemChangeKind::Added,
                    gold_before: None,
                    gold_after: gold(c),
                    stats: stat_changes(&BTreeMap::new(), &numbers(&c["stats"])),
                }),
                (Some(p), None) => Some(ItemChange {
                    item_id: id,
                    name: name(p),
                    kind: ItemChangeKind::Removed,
                    gold_before: gold(p),
                    gold_after: None,
                    stats: stat_changes(&numbers(&p["stats"]), &BTreeMap::new()),
                }),
                (Some(p), Some(c)) => {
                    let stats = stat_changes(&numbers(&p["stats"]), &numbers(&c["stats"]));
                    (gold(p) != gold(c) || !stats.is_empty()).then(|| ItemChange {
                        item_id: id,
                        name: name(c),
                        kind: ItemChangeKind::Changed,
                        gold_before: gold(p),
                        gold_after: gold(c),
                        stats,
                    })
                }
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn load(name: &str) -> Value {
        let p = format!(
            "{}/tests/fixtures/ddragon/{name}.json",
            env!("CARGO_MANIFEST_DIR")
        );
        serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
    }

    #[test]
    fn champion_diff_lists_only_changed_base_stats() {
        let d = diff_champions(&load("champion_prev"), &load("champion_cur"));
        let names: Vec<_> = d.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(names, ["Aatrox", "Ahri"]); // Ashe is unchanged
        let aatrox = &d[0];
        assert_eq!(aatrox.champion_id, 266);
        assert_eq!(aatrox.stats.len(), 1);
        assert_eq!(aatrox.stats[0].stat, "armorperlevel");
        assert!((aatrox.stats[0].after - aatrox.stats[0].before + 0.5).abs() < 1e-9);
        let ahri = &d[1];
        assert_eq!(ahri.stats[0].stat, "hp");
        assert_eq!((ahri.stats[0].before, ahri.stats[0].after), (580.0, 590.0));
    }

    #[test]
    fn item_diff_covers_added_removed_changed_and_skips_other_maps() {
        let d = diff_items(&load("item_prev"), &load("item_cur"));
        let by = |id: u32| d.iter().find(|i| i.item_id == id).unwrap();
        let ids: Vec<u32> = d.iter().map(|i| i.item_id).collect();
        assert_eq!(ids, [3089, 9997, 9998]); // 9996 is not on Summoner's Rift
        let changed = by(3089);
        assert_eq!(changed.kind, ItemChangeKind::Changed);
        assert_eq!(
            (changed.gold_before, changed.gold_after),
            (Some(3400), Some(3500))
        );
        assert_eq!(changed.stats.len(), 1);
        assert_eq!(changed.stats[0].stat, "FlatMagicDamageMod");
        assert_eq!(
            (changed.stats[0].before, changed.stats[0].after),
            (140.0, 130.0)
        );
        let added = by(9998);
        assert_eq!(added.kind, ItemChangeKind::Added);
        assert_eq!((added.gold_before, added.gold_after), (None, Some(1000)));
        assert_eq!(added.stats[0].stat, "FlatHPPoolMod");
        let removed = by(9997);
        assert_eq!(removed.kind, ItemChangeKind::Removed);
        assert_eq!(removed.name, "Objet retiré");
        assert_eq!(removed.gold_after, None);
    }

    #[test]
    fn identical_versions_and_garbage_give_no_change() {
        let c = load("champion_cur");
        let i = load("item_cur");
        assert!(diff_champions(&c, &c).is_empty());
        assert!(diff_items(&i, &i).is_empty());
        assert!(diff_champions(&Value::Null, &c).is_empty());
        assert!(diff_items(&i, &serde_json::json!([])).is_empty());
    }
}
