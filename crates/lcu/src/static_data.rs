//! Data Dragon static data (fr_FR or en_US): champion, rune, item and summoner spell
//! names and image URLs.

use hpl_shared::{
    Ability, BaseStats, Catalog, ChampionSkin, ChampionStats, Labels, Language, RuneTree,
};
use serde_json::Value;
use std::collections::HashMap;
use std::path::Path;
use std::time::Duration;

const DEFAULT_BASE: &str = "https://ddragon.leagueoflegends.com";
/// Images are always served by the real CDN (loaded by the UI's webview).
const IMAGE_BASE: &str = "https://ddragon.leagueoflegends.com";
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

const SHARDS_EN: [(u32, &str); 9] = [
    (5001, "Health Scaling"),
    (5002, "Armor"),
    (5003, "Magic Resist"),
    (5005, "Attack Speed"),
    (5007, "Ability Haste"),
    (5008, "Adaptive Force"),
    (5010, "Move Speed"),
    (5011, "Health"),
    (5013, "Tenacity and Slow Resist"),
];

/// Data Dragon serves the shard images without listing them.
const SHARD_ICONS: [(u32, &str); 9] = [
    (5001, "HealthScaling"),
    (5002, "Armor"),
    (5003, "MagicRes"),
    (5005, "AttackSpeed"),
    (5007, "CDRScaling"),
    (5008, "AdaptiveForce"),
    (5010, "MovementSpeed"),
    (5011, "HealthPlus"),
    (5013, "Tenacity"),
];

#[derive(Debug, Clone, PartialEq, Eq)]
struct Champion {
    /// Data Dragon id used in image paths (`MonkeyKing`).
    key: String,
    /// Localised display name (`Wukong`).
    name: String,
    profile: ChampionProfile,
    stats: Option<BaseStats>,
}

/// What Data Dragon says of a champion's class and damage.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ChampionProfile {
    /// `Tank`, `Mage`, `Fighter`…
    pub tags: Vec<String>,
    /// 0 to 10, Riot's own rough rating.
    pub attack: u64,
    pub magic: u64,
}

/// The documents as downloaded, kept on disk between two runs.
#[derive(serde::Serialize, serde::Deserialize)]
struct Docs {
    version: String,
    /// Absent des listes gardées avant le choix de la langue (= français).
    #[serde(default)]
    language: Language,
    champion: Value,
    runes: Value,
    items: Value,
    summoner: Value,
}

impl Docs {
    fn build(&self) -> StaticData {
        StaticData::from_json(
            self.version.clone(),
            &self.champion,
            &self.runes,
            &self.items,
            &self.summoner,
        )
        .in_language(self.language)
    }

    /// Written beside, then renamed: a cut write never leaves half a file.
    fn save(&self, path: &Path) -> std::io::Result<()> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let tmp = path.with_extension("tmp");
        std::fs::write(&tmp, serde_json::to_vec(self)?)?;
        std::fs::rename(tmp, path)
    }
}

/// Localised names for the UI. `Default` is an empty set (every lookup falls back),
/// usable when Data Dragon is unreachable.
#[derive(Debug, Clone, Default)]
pub struct StaticData {
    pub version: String,
    language: Language,
    champions: HashMap<u32, Champion>,
    runes: HashMap<u32, String>,
    items: HashMap<u32, String>,
    spells: HashMap<u32, String>,
    /// Rune / style id → icon path under `/cdn/img/` (`perk-images/…png`).
    rune_icons: HashMap<u32, String>,
    /// Spell key → image file name (`SummonerFlash.png`).
    spell_images: HashMap<u32, String>,
    rune_trees: Vec<RuneTree>,
    item_gold: HashMap<u32, u32>,
    /// Item id → direct components.
    item_from: HashMap<u32, Vec<u32>>,
    item_texts: HashMap<u32, String>,
    rune_texts: HashMap<u32, String>,
}

impl StaticData {
    /// Loads the latest Data Dragon version. `base` overrides the Data Dragon
    /// host (tests).
    pub async fn load(base: Option<String>) -> Result<StaticData, reqwest::Error> {
        Self::load_keeping(base, None).await
    }

    /// The set kept in `cache` by a previous run, for an immediate start.
    /// `None` when there is no file or it cannot be read.
    pub fn cached(cache: &Path) -> Option<StaticData> {
        Self::cached_in(cache, Language::Fr)
    }

    /// Like [`StaticData::cached`]: `None` too when the set kept is in
    /// another language.
    pub fn cached_in(cache: &Path, language: Language) -> Option<StaticData> {
        let docs: Docs = serde_json::from_slice(&std::fs::read(cache).ok()?).ok()?;
        if docs.language != language {
            return None;
        }
        Some(docs.build()).filter(|d| !d.champions.is_empty())
    }

    /// Like [`StaticData::load`], keeping the documents in `cache`: they are
    /// downloaded again only when Data Dragon has a new version.
    pub async fn load_keeping(
        base: Option<String>,
        cache: Option<&Path>,
    ) -> Result<StaticData, reqwest::Error> {
        Self::load_in(base, cache, Language::Fr).await
    }

    /// Like [`StaticData::load_keeping`], in the given language.
    pub async fn load_in(
        base: Option<String>,
        cache: Option<&Path>,
        language: Language,
    ) -> Result<StaticData, reqwest::Error> {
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
        let kept = cache
            .and_then(|p| std::fs::read(p).ok())
            .and_then(|b| serde_json::from_slice::<Docs>(&b).ok())
            .filter(|d| d.version == version && d.language == language);
        if let Some(docs) = kept {
            return Ok(docs.build());
        }
        let locale = language.ddragon_locale();
        let data = |file: &str| format!("/cdn/{version}/data/{locale}/{file}");
        let (champion, runes, items, summoner) = tokio::try_join!(
            get(data("champion.json")),
            get(data("runesReforged.json")),
            get(data("item.json")),
            get(data("summoner.json")),
        )?;
        let docs = Docs {
            version,
            language,
            champion,
            runes,
            items,
            summoner,
        };
        let built = docs.build();
        if let Some(path) = cache.filter(|_| !built.champions.is_empty()) {
            if let Err(e) = docs.save(path) {
                tracing::warn!("liste de Data Dragon non gardée : {e}");
            }
        }
        Ok(built)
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
                        stats: base_stats(&v),
                        profile: ChampionProfile {
                            tags: v["tags"]
                                .as_array()
                                .into_iter()
                                .flatten()
                                .filter_map(|t| t.as_str().map(str::to_string))
                                .collect(),
                            attack: v["info"]["attack"].as_u64().unwrap_or(0),
                            magic: v["info"]["magic"].as_u64().unwrap_or(0),
                        },
                    },
                ))
            })
            .collect();

        let mut runes: HashMap<u32, String> = SHARDS_FR
            .iter()
            .map(|(id, n)| (*id, (*n).to_string()))
            .collect();
        let mut rune_icons = HashMap::new();
        let id_of = |v: &Value| u32::try_from(v.get("id").and_then(Value::as_u64)?).ok();
        let id_name = |v: &Value| Some((id_of(v)?, name_of(v)?));
        let id_icon = |v: &Value| {
            let icon = v.get("icon").and_then(Value::as_str)?;
            Some((id_of(v)?, icon.to_string()))
        };
        for style in runes_reforged.as_array().into_iter().flatten() {
            runes.extend(id_name(style));
            rune_icons.extend(id_icon(style));
            let slot_runes = style
                .get("slots")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|slot| slot.get("runes").and_then(Value::as_array))
                .flatten();
            for rune in slot_runes {
                runes.extend(id_name(rune));
                rune_icons.extend(id_icon(rune));
            }
        }

        let rune_texts = runes_reforged
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|style| style["slots"].as_array())
            .flatten()
            .filter_map(|slot| slot["runes"].as_array())
            .flatten()
            .filter_map(|r| Some((id_of(r)?, plain_text(r["shortDesc"].as_str()?))))
            .collect();

        let rune_trees = runes_reforged
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|style| {
                Some(RuneTree {
                    id: id_of(style)?,
                    slots: style["slots"]
                        .as_array()?
                        .iter()
                        .map(|slot| {
                            slot["runes"]
                                .as_array()
                                .into_iter()
                                .flatten()
                                .filter_map(id_of)
                                .collect()
                        })
                        .collect(),
                })
            })
            .collect();
        let item_numbers = entries(item)
            .into_iter()
            .filter_map(|(id, v)| Some((id.parse::<u32>().ok()?, v)))
            .collect::<Vec<_>>();
        let item_gold = item_numbers
            .iter()
            .filter_map(|(id, v)| Some((*id, u32::try_from(v["gold"]["total"].as_u64()?).ok()?)))
            .collect();
        let item_from = item_numbers
            .iter()
            .filter_map(|(id, v)| {
                let from = v["from"]
                    .as_array()?
                    .iter()
                    .filter_map(|c| c.as_str()?.parse().ok())
                    .collect();
                Some((*id, from))
            })
            .collect();
        let item_texts = item_numbers
            .iter()
            .filter_map(|(id, v)| Some((*id, plain_text(v["description"].as_str()?))))
            .collect();
        let items = entries(item)
            .into_iter()
            .filter_map(|(id, v)| Some((id.parse().ok()?, name_of(&v)?)))
            .collect();
        let summoner = entries(summoner);
        let spells = summoner
            .iter()
            .filter_map(|(_, v)| Some((key_num(v)?, name_of(v)?)))
            .collect();
        let spell_images = summoner
            .iter()
            .filter_map(|(_, v)| {
                let full = v.pointer("/image/full").and_then(Value::as_str)?;
                Some((key_num(v)?, full.to_string()))
            })
            .collect();

        StaticData {
            version,
            language: Language::Fr,
            champions,
            runes,
            items,
            spells,
            rune_icons,
            spell_images,
            rune_trees,
            item_gold,
            item_from,
            item_texts,
            rune_texts,
        }
    }

    /// Passive and spells of one champion, read from Data Dragon on demand (a
    /// static file, not the Riot API). Empty for an unknown champion or before
    /// the static data has loaded.
    pub async fn champion_kit(
        &self,
        base: Option<String>,
        champion_id: u32,
    ) -> Result<Vec<Ability>, reqwest::Error> {
        let found = self.champion_doc(base, champion_id).await?;
        Ok(found
            .map(|(key, doc)| kit_from_json(&self.version, key, &doc))
            .unwrap_or_default())
    }

    /// Skins of one champion without its default look nor the chromas, read
    /// like [`StaticData::champion_kit`].
    pub async fn champion_skins(
        &self,
        base: Option<String>,
        champion_id: u32,
    ) -> Result<Vec<ChampionSkin>, reqwest::Error> {
        let found = self.champion_doc(base, champion_id).await?;
        Ok(found
            .map(|(key, doc)| skins_from_json(key, &doc))
            .unwrap_or_default())
    }

    /// Key and `champion/{key}.json` document of a champion.
    async fn champion_doc(
        &self,
        base: Option<String>,
        champion_id: u32,
    ) -> Result<Option<(&str, Value)>, reqwest::Error> {
        let Some(champion) = self.champions.get(&champion_id) else {
            return Ok(None);
        };
        let base = base.unwrap_or_else(|| DEFAULT_BASE.to_string());
        let url = format!(
            "{}/cdn/{}/data/{}/champion/{}.json",
            base.trim_end_matches('/'),
            self.version,
            self.language.ddragon_locale(),
            champion.key
        );
        let http = reqwest::Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .build()?;
        let doc: Value = http
            .get(url)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        Ok(Some((&champion.key, doc)))
    }

    /// `"26.10.1"` → `"26.10"`.
    pub fn patch(&self) -> String {
        self.version
            .split('.')
            .take(2)
            .collect::<Vec<_>>()
            .join(".")
    }

    /// Id of the champion with this Data Dragon key (case ignored).
    pub fn champion_id_by_key(&self, key: &str) -> Option<u32> {
        self.champions
            .iter()
            .find(|(_, c)| c.key.eq_ignore_ascii_case(key))
            .map(|(id, _)| *id)
    }

    pub fn champion_profile(&self, id: u32) -> Option<&ChampionProfile> {
        self.champions.get(&id).map(|c| &c.profile)
    }

    /// Name and image URL of an item Data Dragon knows.
    pub fn item_price(&self, id: u32) -> u32 {
        self.item_gold.get(&id).copied().unwrap_or(0)
    }

    /// Gold still to pay for `id` with `inventory`: owned components (at any
    /// depth) are deducted, each one once.
    pub fn item_cost_left(&self, id: u32, inventory: &[u32]) -> u32 {
        fn owned_value(data: &StaticData, id: u32, left: &mut Vec<u32>, depth: u8) -> u32 {
            let mut value = 0;
            for &part in data.item_from.get(&id).into_iter().flatten() {
                if let Some(i) = left.iter().position(|&x| x == part) {
                    left.swap_remove(i);
                    value += data.item_price(part);
                } else if depth < 4 {
                    value += owned_value(data, part, left, depth + 1);
                }
            }
            value
        }
        let owned = owned_value(self, id, &mut inventory.to_vec(), 0);
        self.item_price(id).saturating_sub(owned)
    }

    pub fn champion_image(&self, id: u32) -> Option<String> {
        let c = self.champions.get(&id)?;
        Some(format!(
            "{IMAGE_BASE}/cdn/{}/img/champion/{}.png",
            self.version, c.key
        ))
    }

    pub fn item(&self, id: u32) -> Option<(String, String)> {
        let name = self.items.get(&id)?.clone();
        let icon = format!("{IMAGE_BASE}/cdn/{}/img/item/{id}.png", self.version);
        Some((name, icon))
    }

    pub fn champion_name(&self, id: u32) -> String {
        self.champions
            .get(&id)
            .map(|c| c.name.clone())
            .unwrap_or_else(|| format!("Champion {id}"))
    }

    /// The champion's name, empty while unknown: for what HPL writes in the
    /// client, where an id would stay.
    pub fn known_champion_name(&self, id: u32) -> String {
        self.champions
            .get(&id)
            .map(|c| c.name.clone())
            .unwrap_or_default()
    }

    /// Every champion, item, spell and rune with its image URL (profile and
    /// history screens). Ids without a known icon have a name only.
    pub fn language(&self) -> Language {
        self.language
    }

    /// Stat shards are not in Data Dragon: their names follow the language here.
    fn in_language(mut self, language: Language) -> Self {
        self.language = language;
        if language == Language::En {
            self.runes
                .extend(SHARDS_EN.iter().map(|(id, n)| (*id, (*n).to_string())));
        }
        self
    }

    pub fn catalog(&self) -> Catalog {
        let version = &self.version;
        Catalog {
            version: version.clone(),
            language: self.language,
            champion_names: self
                .champions
                .iter()
                .map(|(id, c)| (*id, c.name.clone()))
                .collect(),
            champion_images: self
                .champions
                .iter()
                .map(|(id, c)| {
                    let url = format!("{IMAGE_BASE}/cdn/{version}/img/champion/{}.png", c.key);
                    (*id, url)
                })
                .collect(),
            item_names: self.items.clone(),
            item_icons: self
                .items
                .keys()
                .map(|id| (*id, format!("{IMAGE_BASE}/cdn/{version}/img/item/{id}.png")))
                .collect(),
            spell_names: self.spells.clone(),
            spell_icons: self
                .spell_images
                .iter()
                .map(|(id, full)| (*id, format!("{IMAGE_BASE}/cdn/{version}/img/spell/{full}")))
                .collect(),
            rune_names: self.runes.clone(),
            rune_icons: self
                .rune_icons
                .iter()
                .map(|(id, path)| (*id, format!("{IMAGE_BASE}/cdn/img/{path}")))
                .chain(self.shard_icons())
                .collect(),
            rune_trees: self.rune_trees.clone(),
            item_gold: self.item_gold.clone(),
            item_texts: self.item_texts.clone(),
            item_from: self.item_from.clone(),
            rune_texts: self.rune_texts.clone(),
            champion_stats: self
                .champions
                .iter()
                .filter_map(|(id, c)| Some((*id, c.stats.clone()?)))
                .collect(),
        }
    }

    /// Names and image URLs for the champion and, when given, for every rune /
    /// item / spell of the build (ids without a known name or icon are left out).
    /// The stat shard images; none before Data Dragon is loaded, like the
    /// other icons.
    pub(crate) fn shard_icons(&self) -> impl Iterator<Item = (u32, String)> + '_ {
        SHARD_ICONS
            .iter()
            .filter(|_| !self.version.is_empty())
            .map(|(id, name)| {
                let path = format!("perk-images/StatMods/StatMods{name}Icon.png");
                (*id, format!("{IMAGE_BASE}/cdn/img/{path}"))
            })
    }

    pub fn labels_for(&self, champion_id: u32, stats: Option<&ChampionStats>) -> Labels {
        let version = &self.version;
        let champion = self.champions.get(&champion_id);
        let champion_image = champion
            .map(|c| format!("{IMAGE_BASE}/cdn/{version}/img/champion/{}.png", c.key))
            .unwrap_or_default();
        // Splash art is not versioned on Data Dragon.
        let champion_splash = champion
            .map(|c| format!("{IMAGE_BASE}/cdn/img/champion/splash/{}_0.jpg", c.key))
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
            None => (HashMap::new(), HashMap::new(), HashMap::new()),
            Some(s) => {
                let r = &s.runes.value;
                let mut rune_ids = [r.primary_style_id, r.sub_style_id]
                    .into_iter()
                    .chain(r.perk_ids.iter().copied())
                    .chain(r.shard_ids.iter().copied())
                    // Les builds alternatifs sont listés par leur nom eux aussi.
                    .chain(s.builds.iter().flat_map(|b| {
                        [b.runes.primary_style_id, b.runes.sub_style_id]
                            .into_iter()
                            .chain(b.runes.perk_ids.iter().copied())
                            .chain(b.runes.shard_ids.iter().copied())
                    }));
                let mut item_ids = s
                    .start_items
                    .value
                    .iter()
                    .chain(s.core_items.value.iter())
                    .copied()
                    .chain(s.boots.as_ref().map(|b| b.value))
                    .chain(s.builds.iter().flat_map(|b| b.core.iter().copied()));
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
        let rune_icons = rune_names
            .keys()
            .filter_map(|id| {
                let path = self.rune_icons.get(id)?;
                Some((*id, format!("{IMAGE_BASE}/cdn/img/{path}")))
            })
            .collect();
        // Item images are named after the id; only for items Data Dragon knows.
        let item_icons = item_names
            .keys()
            .map(|id| (*id, format!("{IMAGE_BASE}/cdn/{version}/img/item/{id}.png")))
            .collect();
        let spell_icons = spell_names
            .keys()
            .filter_map(|id| {
                let full = self.spell_images.get(id)?;
                Some((*id, format!("{IMAGE_BASE}/cdn/{version}/img/spell/{full}")))
            })
            .collect();
        Labels {
            champion_name: self.champion_name(champion_id),
            champion_image,
            champion_splash,
            rune_names,
            item_names,
            spell_names,
            rune_icons,
            item_icons,
            spell_icons,
        }
    }
}

/// `stats`, `tags` et `partype` d'une entrée de `champion.json` ; `None` sans statistiques.
fn base_stats(champion: &Value) -> Option<BaseStats> {
    let stats = champion["stats"].as_object()?;
    let n = |key: &str| stats.get(key).and_then(Value::as_f64).unwrap_or(0.0);
    Some(BaseStats {
        hp: n("hp"),
        hp_per_level: n("hpperlevel"),
        mp: n("mp"),
        mp_per_level: n("mpperlevel"),
        armor: n("armor"),
        armor_per_level: n("armorperlevel"),
        magic_resist: n("spellblock"),
        magic_resist_per_level: n("spellblockperlevel"),
        attack_damage: n("attackdamage"),
        attack_damage_per_level: n("attackdamageperlevel"),
        attack_speed: n("attackspeed"),
        attack_speed_per_level: n("attackspeedperlevel"),
        move_speed: n("movespeed"),
        range: n("attackrange"),
        tags: champion["tags"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|t| t.as_str().map(str::to_string))
            .collect(),
        resource: champion["partype"].as_str().unwrap_or_default().to_string(),
    })
}

/// A chroma names its skin in `parentSkin` and has no picture of its own.
fn skins_from_json(key: &str, doc: &Value) -> Vec<ChampionSkin> {
    doc["data"][key]["skins"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|s| s.get("parentSkin").is_none_or(Value::is_null))
        .filter_map(|s| {
            Some(ChampionSkin {
                number: u32::try_from(s["num"].as_u64()?).ok().filter(|n| *n != 0)?,
                name: s["name"].as_str()?.to_string(),
            })
        })
        .collect()
}

/// Passive then Q, W, E, R from a `champion/{key}.json` document.
fn kit_from_json(version: &str, key: &str, doc: &Value) -> Vec<Ability> {
    let champion = &doc["data"][key];
    let ability = |slot: &str, v: &Value, folder: &str| {
        Some(Ability {
            key: slot.to_string(),
            name: v["name"].as_str()?.to_string(),
            description: plain_text(v["description"].as_str().unwrap_or_default()),
            image: format!(
                "{IMAGE_BASE}/cdn/{version}/img/{folder}/{}",
                v["image"]["full"].as_str()?
            ),
        })
    };
    let passive = ability("P", &champion["passive"], "passive");
    let spells = ["Q", "W", "E", "R"]
        .into_iter()
        .enumerate()
        .filter_map(|(i, slot)| ability(slot, &champion["spells"][i], "spell"));
    passive.into_iter().chain(spells).collect()
}

/// Data Dragon markup to text: `<br>` and `<li>` start a line, other tags go.
fn plain_text(html: &str) -> String {
    let mut out = String::new();
    let mut rest = html;
    while let Some(open) = rest.find('<') {
        out.push_str(&rest[..open]);
        let Some(close) = rest[open..].find('>') else {
            rest = &rest[open..];
            break;
        };
        let tag = &rest[open + 1..open + close];
        if tag.starts_with("br") || tag.starts_with("li") || tag == "/stats" {
            out.push('\n');
        }
        rest = &rest[open + close + 1..];
    }
    out.push_str(rest);
    let out = out.replace("&nbsp;", " ").replace("&amp;", "&");
    out.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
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

    #[test]
    fn catalog_carries_champion_base_stats_tags_and_resource() {
        let champion = json!({"data": {
            "Ahri": {"id": "Ahri", "key": "103", "name": "Ahri", "tags": ["Mage", "Assassin"], "partype": "Mana",
                "stats": {"hp": 590, "hpperlevel": 104, "mp": 418, "armor": 21, "spellblock": 30,
                    "attackdamage": 53, "attackdamageperlevel": 3, "attackspeed": 0.668, "movespeed": 330, "attackrange": 550}},
            "Vide": {"id": "Vide", "key": "1", "name": "Vide"}
        }});
        let c = StaticData::from_json(
            "16.1.1".into(),
            &champion,
            &json!([]),
            &json!({}),
            &json!({}),
        )
        .catalog();
        let ahri = &c.champion_stats[&103];
        assert_eq!(
            (ahri.hp, ahri.hp_per_level, ahri.magic_resist),
            (590.0, 104.0, 30.0)
        );
        assert_eq!(
            (ahri.attack_speed, ahri.move_speed, ahri.range),
            (0.668, 330.0, 550.0)
        );
        assert_eq!(
            (ahri.tags.clone(), ahri.resource.as_str()),
            (vec!["Mage".to_string(), "Assassin".into()], "Mana")
        );
        // Sans statistiques publiées : pas d'entrée plutôt que des zéros.
        assert!(!c.champion_stats.contains_key(&1));
    }

    #[test]
    fn catalog_carries_rune_trees_item_prices_and_plain_item_texts() {
        let d = StaticData::from_json(
            "16.1.1".into(),
            &json!({"data": {}}),
            &json!([{"id": 8100, "name": "Domination", "slots": [
                {"runes": [{"id": 8112, "name": "a", "shortDesc": "Inflige <b>plus</b> de dégâts.<br>Vite."}, {"id": 8128, "name": "b"}]},
                {"runes": [{"id": 8126, "name": "c"}]}]}]),
            &json!({"data": {"1056": {"name": "Anneau", "gold": {"total": 400},
                "description": "<mainText><stats><attention>18</attention> puissance<br><attention>90</attention> PV</stats><br><br><passive>Focus</passive> : mana &amp; plus</mainText>"},
                "3000": {"name": "Fini", "from": ["1056", "1056"]}}}),
            &json!({"data": {}}),
        );
        let c = d.catalog();
        assert_eq!(c.rune_trees.len(), 1);
        assert_eq!(c.rune_trees[0].slots, vec![vec![8112, 8128], vec![8126]]);
        assert_eq!(c.item_gold[&1056], 400);
        assert_eq!(
            c.item_texts[&1056],
            "18 puissance\n90 PV\nFocus : mana & plus"
        );
        assert_eq!(c.rune_texts[&8112], "Inflige plus de dégâts.\nVite.");
        assert!(!c.rune_texts.contains_key(&8128));
        assert_eq!(c.item_from[&3000], vec![1056, 1056]);
        assert!(!c.item_from.contains_key(&1056));
    }

    #[test]
    fn skins_leave_out_the_default_look_and_the_chromas() {
        let doc = json!({"data": {"Ahri": {"skins": [
            {"num": 0, "name": "default"},
            {"num": 4, "name": "Ahri popstar", "chromas": true},
            {"num": 8, "name": "Ahri popstar (améthyste)", "parentSkin": 4},
            {"num": 14, "name": "Ahri gardienne des étoiles"},
            {"name": "sans numéro"}]}}});
        let skins: Vec<_> = skins_from_json("Ahri", &doc)
            .into_iter()
            .map(|s| (s.number, s.name))
            .collect();
        assert_eq!(
            skins,
            [
                (4, "Ahri popstar".to_string()),
                (14, "Ahri gardienne des étoiles".to_string())
            ]
        );
        assert!(skins_from_json("Nobody", &doc).is_empty());
    }

    #[test]
    fn champion_kit_lists_the_passive_then_the_four_spells() {
        let doc = json!({"data": {"Ahri": {
            "passive": {"name": "Essence", "description": "Soigne.<br>Vite.", "image": {"full": "Ahri_P.png"}},
            "spells": [
                {"name": "Orbe", "description": "q", "image": {"full": "AhriQ.png"}},
                {"name": "Feu", "description": "w", "image": {"full": "AhriW.png"}},
                {"name": "Charme", "description": "e", "image": {"full": "AhriE.png"}},
                {"name": "Assaut", "description": "r", "image": {"full": "AhriR.png"}}]}}});
        let kit = kit_from_json("16.1.1", "Ahri", &doc);
        let keys: Vec<&str> = kit.iter().map(|a| a.key.as_str()).collect();
        assert_eq!(keys, ["P", "Q", "W", "E", "R"]);
        assert_eq!(kit[0].description, "Soigne.\nVite.");
        assert!(kit[0].image.ends_with("/cdn/16.1.1/img/passive/Ahri_P.png"));
        assert!(kit[1].image.ends_with("/cdn/16.1.1/img/spell/AhriQ.png"));
        assert!(kit_from_json("16.1.1", "Nobody", &doc).is_empty());
    }
}
