//! The connected account's champions and skins, read from the local League
//! client with GET requests only, and the last good read kept on this PC in
//! `collection.json` (never sent anywhere).
//!
//! Endpoint shapes: `swagger.json` of github.com/dysolix/hasagi-types
//! (`/lol-summoner/v1/current-summoner`,
//! `/lol-champions/v1/inventories/{summonerId}/champions-minimal` and
//! `…/skins-minimal`, `/lol-catalog/v1/items/CHAMPION_SKIN` for shop prices).
//! Ward skins: `/lol-collections/v1/inventories/{summonerId}/ward-skins`.
//! Rarity, legacy flag and skin lines are not there: they come from the
//! client's game data files, same content as CommunityDragon's
//! `rcp-be-lol-game-data/global/default/v1/skins.json` and `skinlines.json`.
//! The acquisition date is `ownership.rental.purchaseDate`, kept only when
//! plausible.
//! Every field is read on its own: an unexpected entry is skipped, never fatal.

use crate::client::LcuClient;
use crate::summoner::{riot_id_of, CURRENT_SUMMONER_PATH};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use hpl_shared::{
    Collection, CollectionChampion, CollectionIssue, CollectionSkin, CollectionView,
    CollectionWard, SkinRarity,
};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::io::{ErrorKind, Read, Write};
use std::path::PathBuf;
use std::sync::Arc;

const SKIN_DATA_PATH: &str = "/lol-game-data/assets/v1/skins.json";
const SKIN_LINES_PATH: &str = "/lol-game-data/assets/v1/skinlines.json";
const SHOP_PATH: &str = "/lol-catalog/v1/items/CHAMPION_SKIN";
const FILE: &str = "collection.json";
/// Far above what every skin of the game takes.
const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024;
/// Skin line ids of the World Championship (`skinlines.json`).
const WORLDS_LINES: [u32; 16] = [
    1, 2, 3, 4, 5, 6, 8, 75, 107, 130, 145, 158, 194, 207, 220, 232,
];
/// Purchase dates are Unix milliseconds; anything before the game is noise.
const EARLIEST_PURCHASE_MS: u64 = 1_230_768_000_000;
/// Real champions have small ids; the client also lists variants far above.
const MAX_CHAMPION_ID: u32 = 10_000;

fn id_of(entry: &Value, key: &str) -> Option<u32> {
    u32::try_from(entry.get(key)?.as_u64()?)
        .ok()
        .filter(|id| *id > 0)
}

fn name_of(entry: &Value) -> Option<&str> {
    entry.get("name").and_then(Value::as_str)
}

/// Bought, not merely playable (rental, free rotation, subscription).
fn owned(entry: &Value) -> bool {
    entry
        .pointer("/ownership/owned")
        .and_then(Value::as_bool)
        .unwrap_or(false)
}

/// `ownership.rental.purchaseDate` of an owned entry.
fn acquired_at(entry: &Value) -> Option<u64> {
    if !owned(entry) {
        return None;
    }
    entry
        .pointer("/ownership/rental/purchaseDate")
        .and_then(Value::as_u64)
        .filter(|ms| *ms >= EARLIEST_PURCHASE_MS)
}

/// `champions-minimal` body.
pub fn parse_champions(body: &Value) -> Vec<CollectionChampion> {
    let mut seen = HashSet::new();
    body.as_array()
        .into_iter()
        .flatten()
        .filter_map(|c| {
            let id = id_of(c, "id").filter(|id| *id < MAX_CHAMPION_ID)?;
            seen.insert(id).then(|| CollectionChampion {
                id,
                name: name_of(c).unwrap_or_default().to_string(),
                owned: owned(c),
                acquired_at_ms: acquired_at(c),
            })
        })
        .collect()
}

/// `skins-minimal` body: skins of the given champions, default looks left out.
pub fn parse_skins(body: &Value, champions: &HashSet<u32>) -> Vec<CollectionSkin> {
    let mut seen = HashSet::new();
    body.as_array()
        .into_iter()
        .flatten()
        .filter_map(|s| {
            let id = id_of(s, "id")?;
            // A skin id is `championId * 1000 + number`, number 0 = default.
            let champion_id = id_of(s, "championId").unwrap_or(id / 1000);
            let base = s.get("isBase").and_then(Value::as_bool) == Some(true) || id % 1000 == 0;
            if base || !champions.contains(&champion_id) {
                return None;
            }
            let name = name_of(s).filter(|n| !n.is_empty())?;
            seen.insert(id).then(|| CollectionSkin {
                id,
                champion_id,
                name: name.to_string(),
                owned: owned(s),
                rarity: None,
                line: None,
                legacy: None,
                price_rp: None,
                acquired_at_ms: acquired_at(s),
                worlds: false,
            })
        })
        .collect()
}

/// `ward-skins` body (`/lol-collections/v1/inventories/{summonerId}/ward-skins`).
/// Id 0 is the default ward, a real one.
pub fn parse_wards(body: &Value) -> Vec<CollectionWard> {
    let mut seen = HashSet::new();
    body.as_array()
        .into_iter()
        .flatten()
        .filter_map(|w| {
            let id = u32::try_from(w.get("id")?.as_u64()?).ok()?;
            let name = name_of(w).filter(|n| !n.is_empty())?;
            seen.insert(id).then(|| CollectionWard {
                id,
                name: name.to_string(),
                owned: owned(w),
                image: None,
            })
        })
        .collect()
}

/// Biggest ward picture kept, so a surprising file cannot swell the copy.
const MAX_WARD_IMAGE: usize = 200_000;

/// Where each ward's picture is, only under the client's game data.
fn ward_image_paths(body: &Value) -> HashMap<u32, String> {
    body.as_array()
        .into_iter()
        .flatten()
        .filter_map(|w| {
            let id = u32::try_from(w.get("id")?.as_u64()?).ok()?;
            let path = w.get("wardImagePath")?.as_str()?;
            let inside = path.starts_with("/lol-game-data/assets/") && !path.contains("..");
            inside.then(|| (id, path.to_string()))
        })
        .collect()
}

/// `data:` URL of a PNG or JPEG body; `None` for anything else.
fn data_url(bytes: &[u8]) -> Option<String> {
    let mime = if bytes.starts_with(b"\x89PNG") {
        "image/png"
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        "image/jpeg"
    } else {
        return None;
    };
    (bytes.len() <= MAX_WARD_IMAGE)
        .then(|| format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}

/// Wards with their pictures. Each picture is optional: the list stands without.
async fn read_wards(client: &LcuClient, body: &Value) -> Vec<CollectionWard> {
    let paths = ward_image_paths(body);
    let mut wards = parse_wards(body);
    for ward in &mut wards {
        if let Some(path) = paths.get(&ward.id) {
            ward.image = client.get_bytes(path).await.ok().and_then(|b| data_url(&b));
        }
    }
    wards
}

/// What the game data file says of one skin.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct SkinDetails {
    pub rarity: Option<SkinRarity>,
    pub legacy: Option<bool>,
    pub line_id: Option<u32>,
}

fn rarity_of(code: &str) -> Option<SkinRarity> {
    Some(match code {
        "kNoRarity" => SkinRarity::Standard,
        "kRare" => SkinRarity::Rare,
        "kEpic" => SkinRarity::Epic,
        "kLegendary" => SkinRarity::Legendary,
        "kMythic" => SkinRarity::Mythic,
        "kUltimate" => SkinRarity::Ultimate,
        "kTranscendent" => SkinRarity::Transcendent,
        "kExalted" => SkinRarity::Exalted,
        _ => return None,
    })
}

/// Game data `skins.json`: an object of skins carrying `id`, `rarity`,
/// `isLegacy` and `skinLines` (almost always a single one).
pub fn parse_skin_details(body: &Value) -> HashMap<u32, SkinDetails> {
    body.as_object()
        .into_iter()
        .flatten()
        .filter_map(|(_, s)| {
            let line_id = s
                .get("skinLines")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .find_map(|l| id_of(l, "id"));
            let details = SkinDetails {
                rarity: s.get("rarity").and_then(Value::as_str).and_then(rarity_of),
                legacy: s.get("isLegacy").and_then(Value::as_bool),
                line_id,
            };
            Some((id_of(s, "id")?, details))
        })
        .collect()
}

/// World Championship lines: known ids (winners 2011-2025 and the event line),
/// else the winners' line name, so that coming years still count.
pub fn is_worlds_line(id: u32, name: &str) -> bool {
    WORLDS_LINES.contains(&id)
        || name.starts_with("Champions du monde")
        || name.starts_with("World Champions")
}

/// Game data `skinlines.json`: `[{id, name}]`.
pub fn parse_skin_lines(body: &Value) -> HashMap<u32, String> {
    body.as_array()
        .into_iter()
        .flatten()
        .filter_map(|l| {
            let name = name_of(l).filter(|n| !n.is_empty())?;
            Some((id_of(l, "id")?, name.to_string()))
        })
        .collect()
}

/// `lol-catalog` items: the base price in RP of those sold for RP.
pub fn parse_prices(body: &Value) -> HashMap<u32, u32> {
    body.as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| {
            let cost = item
                .get("prices")?
                .as_array()?
                .iter()
                .find(|p| p.get("currency").and_then(Value::as_str) == Some("RP"))?;
            Some((id_of(item, "itemId")?, id_of(cost, "cost")?))
        })
        .collect()
}

/// The last good read, on this PC.
pub struct CollectionStore {
    dir: PathBuf,
}

impl CollectionStore {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    /// `None` when there is no copy or it cannot be read.
    pub fn load(&self) -> Option<Collection> {
        let file = match std::fs::File::open(self.dir.join(FILE)) {
            Ok(f) => f,
            Err(e) => {
                if e.kind() != ErrorKind::NotFound {
                    tracing::warn!("collection illisible : {e}");
                }
                return None;
            }
        };
        let mut text = Vec::new();
        if let Err(e) = file.take(MAX_FILE_BYTES).read_to_end(&mut text) {
            tracing::warn!("collection illisible : {e}");
            return None;
        }
        serde_json::from_slice(&text)
            .map_err(|e| tracing::warn!("collection enregistrée invalide : {e}"))
            .ok()
    }

    /// Through a temporary file then a rename, so a cut never leaves half a file.
    pub fn save(&self, collection: &Collection) -> std::io::Result<()> {
        std::fs::create_dir_all(&self.dir)?;
        let json = serde_json::to_vec(collection)?;
        let tmp = self
            .dir
            .join(format!("{FILE}.{}.tmp", uuid::Uuid::new_v4()));
        let written = std::fs::File::create(&tmp)
            .and_then(|mut f| f.write_all(&json).and_then(|()| f.sync_all()))
            .and_then(|()| std::fs::rename(&tmp, self.dir.join(FILE)));
        if written.is_err() {
            let _ = std::fs::remove_file(&tmp);
        }
        written
    }
}

/// Skin each chroma belongs to, from the game data `skins.json`.
#[derive(serde::Deserialize)]
struct SkinChromas {
    id: u32,
    #[serde(default)]
    chromas: Option<Vec<Chroma>>,
}

#[derive(serde::Deserialize)]
struct Chroma {
    id: u32,
}

/// Chroma id → id of its skin, read from the client; `None` if it did not answer.
pub async fn fetch_chroma_skins(client: &LcuClient) -> Option<HashMap<u32, u32>> {
    let body = client
        .get_bytes(SKIN_DATA_PATH)
        .await
        .map_err(|e| tracing::debug!("chromas : {e}"))
        .ok()?;
    // Several megabytes: only the ids are kept.
    let skins: HashMap<String, SkinChromas> = serde_json::from_slice(&body).ok()?;
    let pairs = skins.into_values().flat_map(|s| {
        let skin = s.id;
        s.chromas
            .into_iter()
            .flatten()
            .map(move |chroma| (chroma.id, skin))
    });
    Some(pairs.collect())
}

async fn get(client: &LcuClient, path: &str) -> Option<Value> {
    client
        .get::<Value>(path)
        .await
        .map_err(|e| tracing::debug!("collection, {path} : {e}"))
        .ok()
}

/// Rarity, skin line, legacy flag and shop price. Each source is optional: the
/// collection stands without it.
async fn add_extras(client: &LcuClient, skins: &mut [CollectionSkin]) {
    let details = get(client, SKIN_DATA_PATH)
        .await
        .map(|v| parse_skin_details(&v))
        .unwrap_or_default();
    let lines = get(client, SKIN_LINES_PATH)
        .await
        .map(|v| parse_skin_lines(&v))
        .unwrap_or_default();
    let prices = get(client, SHOP_PATH)
        .await
        .map(|v| parse_prices(&v))
        .unwrap_or_default();
    for skin in skins {
        if let Some(d) = details.get(&skin.id) {
            skin.rarity = d.rarity;
            skin.legacy = d.legacy;
            skin.line = d.line_id.and_then(|id| lines.get(&id).cloned());
            skin.worlds = d
                .line_id
                .is_some_and(|id| is_worlds_line(id, skin.line.as_deref().unwrap_or_default()));
        }
        skin.price_rp = prices.get(&skin.id).copied();
    }
}

/// Reads the whole collection of the account `summoner` describes. `None` while
/// the inventory is not loaded: no champion, none owned, or no skin list.
async fn read(client: &LcuClient, summoner: &Value, now_ms: u64) -> Option<Collection> {
    let summoner_id = summoner.get("summonerId").and_then(Value::as_u64)?;
    let puuid = summoner.get("puuid").and_then(Value::as_str)?.to_string();
    let base = format!("/lol-champions/v1/inventories/{summoner_id}");
    let champions = parse_champions(&get(client, &format!("{base}/champions-minimal")).await?);
    if !champions.iter().any(|c| c.owned) {
        return None;
    }
    let ids = champions.iter().map(|c| c.id).collect();
    let mut skins = parse_skins(&get(client, &format!("{base}/skins-minimal")).await?, &ids);
    if skins.is_empty() {
        return None;
    }
    add_extras(client, &mut skins).await;
    // Optional, like the extras: the collection stands without its wards.
    let path = format!("/lol-collections/v1/inventories/{summoner_id}/ward-skins");
    let wards = match get(client, &path).await {
        Some(body) => Some(read_wards(client, &body).await).filter(|w| !w.is_empty()),
        None => None,
    };
    Some(Collection {
        captured_at_ms: now_ms,
        puuid,
        riot_id: riot_id_of(summoner),
        champions,
        skins,
        wards,
    })
}

/// Disk access off the async threads.
async fn blocking<T: Send + 'static>(
    store: &Arc<CollectionStore>,
    work: impl FnOnce(&CollectionStore) -> T + Send + 'static,
) -> Option<T> {
    let store = Arc::clone(store);
    tokio::task::spawn_blocking(move || work(&store)).await.ok()
}

/// A fresh read when the client answers (and it is kept), else the copy of the
/// same account, with the reason. `client` is `None` when League is closed.
pub async fn collection_view(
    client: Option<LcuClient>,
    store: Arc<CollectionStore>,
    now_ms: u64,
) -> CollectionView {
    let mut current_puuid = None;
    let issue = match &client {
        None => CollectionIssue::ClientClosed,
        Some(client) => {
            if let Some(summoner) = get(client, CURRENT_SUMMONER_PATH).await {
                current_puuid = summoner
                    .get("puuid")
                    .and_then(Value::as_str)
                    .map(str::to_string);
                if let Some(collection) = read(client, &summoner, now_ms).await {
                    let copy = collection.clone();
                    if let Some(Err(e)) = blocking(&store, move |s| s.save(&copy)).await {
                        tracing::warn!("collection non enregistrée : {e}");
                    }
                    return CollectionView {
                        collection: Some(collection),
                        issue: None,
                    };
                }
            }
            CollectionIssue::ReadFailed
        }
    };
    let kept = blocking(&store, CollectionStore::load).await.flatten();
    CollectionView {
        collection: kept.filter(|c| current_puuid.as_ref().is_none_or(|p| *p == c.puuid)),
        issue: Some(issue),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Own temporary directory, removed on drop.
    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> Self {
            TempDir(std::env::temp_dir().join(format!("hpl-collection-{}", uuid::Uuid::new_v4())))
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn champions() -> HashSet<u32> {
        HashSet::from([1, 99, 103])
    }

    #[test]
    fn champions_are_read_field_by_field() {
        let body = json!([
            {"id": -1, "name": "None", "ownership": {"owned": false}},
            {"id": 103, "name": "Ahri", "ownership": {"owned": true}},
            {"id": 1, "name": "Annie", "freeToPlay": true, "ownership": {"owned": false, "rental": {"rented": true}}},
            {"id": 99, "name": "Lux"},
            {"id": 99, "name": "Lux again"},
            {"id": 7},
            {"name": "no id"},
            {"id": "103", "name": "text id"},
            {"id": 3000103, "name": "variant"},
            "garbage"
        ]);
        let got = parse_champions(&body);
        let summary: Vec<_> = got
            .iter()
            .map(|c| (c.id, c.name.as_str(), c.owned))
            .collect();
        // Free rotation and rentals are not owned.
        assert_eq!(
            summary,
            [
                (103, "Ahri", true),
                (1, "Annie", false),
                (99, "Lux", false),
                (7, "", false)
            ]
        );
        assert!(parse_champions(&json!({"not": "a list"})).is_empty());
    }

    #[test]
    fn skins_skip_default_looks_and_unknown_champions() {
        let body = json!([
            {"id": 103000, "championId": 103, "name": "Ahri", "isBase": true, "ownership": {"owned": true}},
            {"id": 103001, "championId": 103, "name": "Skin A", "isBase": false, "ownership": {"owned": true}},
            {"id": 99007, "championId": 99, "name": "Skin B", "ownership": {"owned": "yes"}},
            {"id": 1001, "name": "Skin C"},
            {"id": 1000, "championId": 1, "name": "default without flag"},
            {"id": 555001, "championId": 555, "name": "unknown champion"},
            {"id": 103001, "championId": 103, "name": "twice"},
            {"championId": 103, "name": "no id"},
            {"id": 103002, "championId": 103},
            null
        ]);
        let got = parse_skins(&body, &champions());
        let summary: Vec<_> = got
            .iter()
            .map(|s| (s.id, s.champion_id, s.name.as_str(), s.owned))
            .collect();
        assert_eq!(
            summary,
            [
                (103001, 103, "Skin A", true),
                (99007, 99, "Skin B", false),
                (1001, 1, "Skin C", false)
            ]
        );
        assert!(parse_skins(&json!(null), &champions()).is_empty());
    }

    #[test]
    fn wards_are_read_field_by_field() {
        let body = json!([
            {"id": 0, "name": "Balise par défaut", "ownership": {"owned": true}},
            {"id": 12, "name": "Balise hivernale", "ownership": {"owned": false}},
            {"id": 12, "name": "Doublon", "ownership": {"owned": true}},
            {"id": 13, "name": "", "ownership": {"owned": true}},
            {"name": "Sans id"},
            {"id": 14, "name": "Sans ownership"},
            "n'importe quoi"
        ]);
        let wards = parse_wards(&body);
        let shown: Vec<_> = wards
            .iter()
            .map(|w| (w.id, w.name.as_str(), w.owned))
            .collect();
        assert_eq!(
            shown,
            [
                (0, "Balise par défaut", true),
                (12, "Balise hivernale", false),
                (14, "Sans ownership", false),
            ]
        );
        assert!(parse_wards(&json!({"errorCode": "RPC_ERROR"})).is_empty());
    }

    #[test]
    fn a_copy_kept_before_wards_still_loads() {
        let tmp = TempDir::new();
        let store = CollectionStore::new(tmp.0.clone());
        std::fs::create_dir_all(&tmp.0).unwrap();
        std::fs::write(
            tmp.0.join("collection.json"),
            r#"{"capturedAtMs":1,"puuid":"pp","champions":[],"skins":[]}"#,
        )
        .unwrap();
        assert_eq!(store.load().unwrap().wards, None);
    }

    #[test]
    fn details_come_from_the_game_data_file() {
        let body = json!({
            "1001": {"id": 1001, "rarity": "kNoRarity", "isLegacy": false, "skinLines": [{"id": 110}]},
            "1002": {"id": 1002, "rarity": "kEpic", "isLegacy": true, "skinLines": null},
            "1003": {"id": 1003, "rarity": "kUltimate", "skinLines": [{}, {"id": 7}]},
            "1004": {"id": 1004, "rarity": "kSomethingNew", "isLegacy": "no", "skinLines": [{"id": 0}]},
            "1006": {"rarity": "kLegendary"},
            "x": 4
        });
        let got = parse_skin_details(&body);
        let d = |rarity, legacy, line_id| SkinDetails {
            rarity,
            legacy,
            line_id,
        };
        assert_eq!(
            got[&1001],
            d(Some(SkinRarity::Standard), Some(false), Some(110))
        );
        assert_eq!(got[&1002], d(Some(SkinRarity::Epic), Some(true), None));
        assert_eq!(got[&1003], d(Some(SkinRarity::Ultimate), None, Some(7)));
        assert_eq!(got[&1004], d(None, None, None));
        assert_eq!(got.len(), 4, "an entry without id is skipped");
        assert!(parse_skin_details(&json!([])).is_empty());
    }

    #[test]
    fn skin_line_names_and_shop_prices() {
        let lines = parse_skin_lines(&json!([
            {"id": 0, "name": ""}, {"id": 7, "name": "Gardiens"}, {"id": 8, "name": ""}, {"name": "x"}, 3
        ]));
        assert_eq!(lines, HashMap::from([(7, "Gardiens".to_string())]));

        let prices = parse_prices(&json!([
            {"itemId": 1001, "prices": [{"currency": "IP", "cost": 9}, {"currency": "RP", "cost": 750}]},
            {"itemId": 1002, "prices": [{"currency": "RP", "cost": 0}]},
            {"itemId": 1003, "prices": []},
            {"itemId": 1004, "prices": [{"currency": "RP", "cost": -5}]},
            {"prices": [{"currency": "RP", "cost": 100}]},
            null
        ]));
        assert_eq!(prices, HashMap::from([(1001, 750)]));
        assert!(parse_prices(&json!({})).is_empty());
    }

    #[test]
    fn acquisition_date_only_when_the_client_gives_a_plausible_one() {
        let at = |date: Value| json!({"owned": true, "rental": {"purchaseDate": date}});
        let body = json!([
            {"id": 1, "ownership": at(json!(1_600_000_000_000_u64))},
            {"id": 2, "ownership": at(json!(0))},
            {"id": 3, "ownership": at(json!(1_600_000_000_u64))},
            {"id": 4, "ownership": {"owned": true}},
            {"id": 5, "ownership": {"owned": false, "rental": {"purchaseDate": 1_600_000_000_000_u64}}},
            {"id": 6, "ownership": at(json!("2020"))}
        ]);
        let dates: Vec<_> = parse_champions(&body)
            .iter()
            .map(|c| c.acquired_at_ms)
            .collect();
        assert_eq!(
            dates,
            [Some(1_600_000_000_000), None, None, None, None, None]
        );

        let skins = parse_skins(
            &json!([{"id": 103001, "championId": 103, "name": "A", "ownership": at(json!(1_700_000_000_000_u64))}]),
            &champions(),
        );
        assert_eq!(skins[0].acquired_at_ms, Some(1_700_000_000_000));
    }

    #[test]
    fn worlds_lines_are_known_by_id_or_by_name() {
        assert!(is_worlds_line(1, "whatever the locale calls it"));
        assert!(is_worlds_line(8, "Championnat du monde"));
        assert!(is_worlds_line(900, "Champions du monde\u{a0}: 2027"));
        assert!(is_worlds_line(901, "World Champions: 2027"));
        assert!(!is_worlds_line(13, "Monde des dragons"));
        assert!(!is_worlds_line(99, "Merveilles du monde"));
    }

    fn sample(puuid: &str) -> Collection {
        Collection {
            captured_at_ms: 12,
            puuid: puuid.into(),
            riot_id: None,
            champions: vec![CollectionChampion {
                id: 103,
                name: "Ahri".into(),
                owned: true,
                acquired_at_ms: None,
            }],
            skins: Vec::new(),
            wards: None,
        }
    }

    #[test]
    fn store_round_trips_and_ignores_a_broken_file() {
        let tmp = TempDir::new();
        let store = CollectionStore::new(tmp.0.join("nested"));
        assert_eq!(store.load(), None);
        store.save(&sample("pp")).unwrap();
        assert_eq!(store.load(), Some(sample("pp")));
        std::fs::write(tmp.0.join("nested/collection.json"), "{ nope").unwrap();
        assert_eq!(store.load(), None);
    }
}
