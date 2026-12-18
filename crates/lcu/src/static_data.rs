//! Data Dragon static data (fr_FR): champion, rune, item and summoner spell names.

use hpl_shared::{ChampionStats, Labels};
use serde_json::Value;
use std::collections::HashMap;
use std::time::Duration;

const DEFAULT_BASE: &str = "https://ddragon.leagueoflegends.com";
/// Images are always served by the real CDN (loaded by the UI's webview).
const IMAGE_BASE: &str = "https://ddragon.leagueoflegends.com";
const LOCALE: &str = "fr_FR";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);

/// Stat shards are not listed in `runesReforged.json`. Single source of the
/// shard names shown by the UI (it only falls back to `#id`); always labelled,
/// even before Data Dragon has loaded. 5002/5003 only appear in old builds.
const SHARDS_FR: [(u32, &str); 9] = [
    (5001, "PV croissants"),
    (5002, "Armure"),
    (5003, "Résistance magique"),
    (5005, "Vitesse d'attaque"),
    (5007, "Accélération de compétence"),
    (5008, "Force adaptative"),
    (5010, "Vitesse de déplacement"),
    (5011, "PV"),
    (5013, "Ténacité et résistance aux ralentissements"),
];

#[derive(Debug, Clone, PartialEq, Eq)]
struct Champion {
    /// Data Dragon id used in image paths (`MonkeyKing`).
    key: String,
    /// Localised display name (`Wukong`).
    name: String,
}

/// fr_FR names for the UI. `Default` is an empty set (every lookup falls back),
/// usable when Data Dragon is unreachable.
#[derive(Debug, Clone, Default)]
pub struct StaticData {
    pub version: String,
    champions: HashMap<u32, Champion>,
    runes: HashMap<u32, String>,
    items: HashMap<u32, String>,
    spells: HashMap<u32, String>,
}

impl StaticData {
    /// Loads the latest Data Dragon version. `base` overrides the Data Dragon
    /// host (tests).
    pub async fn load(base: Option<String>) -> Result<StaticData, reqwest::Error> {
        let base = base.unwrap_or_else(|| DEFAULT_BASE.to_string());
        let base = base.trim_end_matches('/');
        let http = reqwest::Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .build()?;
        let get = |path: String| {
            let req = http.get(format!("{base}{path}"));
            async move { req.send().await?.error_for_status()?.json::<Value>().await }
        };
        let versions = get("/api/versions.json".into()).await?;
        let version = versions
            .get(0)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let data = |file: &str| format!("/cdn/{version}/data/{LOCALE}/{file}");
        let (champion, runes, items, summoner) = tokio::try_join!(
            get(data("champion.json")),
            get(data("runesReforged.json")),
            get(data("item.json")),
            get(data("summoner.json")),
        )?;
        Ok(Self::from_json(
            version, &champion, &runes, &items, &summoner,
        ))
    }

    /// Builds the maps from the four Data Dragon documents. Malformed entries
    /// are skipped.
    pub fn from_json(
        version: String,
        champion: &Value,
        runes_reforged: &Value,
        item: &Value,
        summoner: &Value,
    ) -> StaticData {
        let entries = |doc: &Value| {
            doc.get("data")
                .and_then(Value::as_object)
                .into_iter()
                .flatten()
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect::<Vec<_>>()
        };
        let name_of = |v: &Value| v.get("name").and_then(Value::as_str).map(str::to_string);
        let key_num = |v: &Value| {
            v.get("key")
                .and_then(Value::as_str)
                .and_then(|k| k.parse::<u32>().ok())
        };

        let champions = entries(champion)
            .into_iter()
            .filter_map(|(id, v)| {
                Some((
                    key_num(&v)?,
                    Champion {
                        key: v
                            .get("id")
                            .and_then(Value::as_str)
                            .unwrap_or(&id)
                            .to_string(),
                        name: name_of(&v)?,
                    },
                ))
            })
            .collect();

        let mut runes: HashMap<u32, String> = SHARDS_FR
            .iter()
            .map(|(id, n)| (*id, (*n).to_string()))
            .collect();
        let id_name = |v: &Value| {
            let id = v.get("id").and_then(Value::as_u64)?;
            Some((u32::try_from(id).ok()?, name_of(v)?))
        };
        for style in runes_reforged.as_array().into_iter().flatten() {
            runes.extend(id_name(style));
            let slot_runes = style
                .get("slots")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|slot| slot.get("runes").and_then(Value::as_array))
                .flatten();
            runes.extend(slot_runes.filter_map(id_name));
        }

        let items = entries(item)
            .into_iter()
            .filter_map(|(id, v)| Some((id.parse().ok()?, name_of(&v)?)))
            .collect();
        let spells = entries(summoner)
            .into_iter()
            .filter_map(|(_, v)| Some((key_num(&v)?, name_of(&v)?)))
            .collect();

        StaticData {
            version,
            champions,
            runes,
            items,
            spells,
        }
    }

    /// `"26.10.1"` → `"26.10"`.
    pub fn patch(&self) -> String {
        self.version
            .split('.')
            .take(2)
            .collect::<Vec<_>>()
            .join(".")
    }

    pub fn champion_name(&self, id: u32) -> String {
        self.champions
            .get(&id)
            .map(|c| c.name.clone())
            .unwrap_or_else(|| format!("Champion {id}"))
    }

    /// Names for the champion and, when given, for every rune / item / spell of
    /// the build (ids without a known name are left out).
    pub fn labels_for(&self, champion_id: u32, stats: Option<&ChampionStats>) -> Labels {
        let champion_image = self
            .champions
            .get(&champion_id)
            .map(|c| {
                format!(
                    "{IMAGE_BASE}/cdn/{}/img/champion/{}.png",
                    self.version, c.key
                )
            })
            .unwrap_or_default();
        let pick = |map: &HashMap<u32, String>, ids: &mut dyn Iterator<Item = u32>| {
            ids.filter_map(|id| map.get(&id).map(|n| (id, n.clone())))
                .collect::<HashMap<_, _>>()
        };
        let shard = |id: u32| {
            SHARDS_FR
                .iter()
                .find(|(s, _)| *s == id)
                .map(|(_, n)| (id, (*n).to_string()))
        };
        let (rune_names, item_names, spell_names) = match stats {
            None => Default::default(),
            Some(s) => {
                let r = &s.runes.value;
                let mut rune_ids = [r.primary_style_id, r.sub_style_id]
                    .into_iter()
                    .chain(r.perk_ids.iter().copied())
                    .chain(r.shard_ids.iter().copied());
                let mut item_ids = s
                    .start_items
                    .value
                    .iter()
                    .chain(s.core_items.value.iter())
                    .copied()
                    .chain(s.boots.as_ref().map(|b| b.value));
                let mut runes = pick(&self.runes, &mut rune_ids);
                for id in &r.shard_ids {
                    if !runes.contains_key(id) {
                        runes.extend(shard(*id));
                    }
                }
                (
                    runes,
                    pick(&self.items, &mut item_ids),
                    pick(&self.spells, &mut s.spells.value.into_iter()),
                )
            }
        };
        Labels {
            champion_name: self.champion_name(champion_id),
            champion_image,
            rune_names,
            item_names,
            spell_names,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn malformed_documents_give_empty_maps() {
        let d = StaticData::from_json(
            "1.2.3".into(),
            &json!({"data": {"X": {"key": "nan", "name": "X"}}}),
            &json!({"not": "an array"}),
            &json!(null),
            &json!({"data": {"S": {"name": "no key"}}}),
        );
        assert_eq!(d.champion_name(1), "Champion 1");
        assert!(d.champions.is_empty() && d.items.is_empty() && d.spells.is_empty());
        // Only the built-in stat shards.
        assert_eq!(d.runes.len(), SHARDS_FR.len());
        assert_eq!(d.patch(), "1.2");
    }
}
