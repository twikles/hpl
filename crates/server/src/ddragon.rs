use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::Value;
use tokio::sync::Mutex;

const DEFAULT_BASE: &str = "https://ddragon.leagueoflegends.com";
const CACHE_TTL: Duration = Duration::from_secs(6 * 3600);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ItemKind {
    Legendary,
    Boots,
    Other,
}

fn has_tag(item: &Value, tag: &str) -> bool {
    item["tags"]
        .as_array()
        .is_some_and(|t| t.iter().any(|v| v.as_str() == Some(tag)))
}

fn classify_one(item: &Value) -> ItemKind {
    let total = item["gold"]["total"].as_u64().unwrap_or(0);
    if has_tag(item, "Boots") && total >= 900 {
        return ItemKind::Boots;
    }
    let no_upgrade = item["into"].as_array().is_none_or(|a| a.is_empty());
    if no_upgrade
        && total >= 2000
        && !has_tag(item, "Boots")
        && !has_tag(item, "Consumable")
        && item["maps"]["11"].as_bool() == Some(true)
    {
        return ItemKind::Legendary;
    }
    ItemKind::Other
}

/// Classifies every entry of Data Dragon's `item.json`.
pub fn classify_items(item_json: &Value) -> HashMap<u32, ItemKind> {
    let Some(data) = item_json["data"].as_object() else {
        return HashMap::new();
    };
    data.iter()
        .filter_map(|(id, item)| Some((id.parse().ok()?, classify_one(item))))
        .collect()
}

/// "26.10.1" | "26.10.512.3344" -> "26.10".
pub fn patch_of(version: &str) -> String {
    version.split('.').take(2).collect::<Vec<_>>().join(".")
}

struct Cached<T> {
    fetched_at: Instant,
    value: T,
}

impl<T: Clone> Cached<T> {
    fn fresh(&self) -> Option<T> {
        (self.fetched_at.elapsed() < CACHE_TTL).then(|| self.value.clone())
    }
}

#[derive(Default)]
struct Cache {
    version: Option<Cached<String>>,
    items: Option<Cached<Arc<HashMap<u32, ItemKind>>>>,
}

/// Data Dragon client with a 6 h in-memory cache.
pub struct DDragon {
    base: String,
    http: reqwest::Client,
    cache: Mutex<Cache>,
}

impl DDragon {
    pub fn new(base: Option<String>) -> Self {
        let base = base.unwrap_or_else(|| DEFAULT_BASE.to_string());
        Self {
            base: base.trim_end_matches('/').to_string(),
            http: reqwest::Client::new(),
            cache: Mutex::new(Cache::default()),
        }
    }

    async fn get_json(&self, path: &str) -> Result<Value, reqwest::Error> {
        self.http
            .get(format!("{}{path}", self.base))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await
    }

    async fn latest_version(&self, cache: &mut Cache) -> Result<String, reqwest::Error> {
        if let Some(v) = cache.version.as_ref().and_then(Cached::fresh) {
            return Ok(v);
        }
        let versions = self.get_json("/api/versions.json").await?;
        let latest = versions[0].as_str().unwrap_or_default().to_string();
        cache.version = Some(Cached {
            fetched_at: Instant::now(),
            value: latest.clone(),
        });
        Ok(latest)
    }

    pub async fn current_patch(&self) -> Result<String, reqwest::Error> {
        let mut cache = self.cache.lock().await;
        Ok(patch_of(&self.latest_version(&mut cache).await?))
    }

    pub async fn items(&self) -> Result<Arc<HashMap<u32, ItemKind>>, reqwest::Error> {
        let mut cache = self.cache.lock().await;
        if let Some(i) = cache.items.as_ref().and_then(Cached::fresh) {
            return Ok(i);
        }
        let version = self.latest_version(&mut cache).await?;
        let json = self
            .get_json(&format!("/cdn/{version}/data/fr_FR/item.json"))
            .await?;
        let items = Arc::new(classify_items(&json));
        cache.items = Some(Cached {
            fetched_at: Instant::now(),
            value: items.clone(),
        });
        Ok(items)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn patch_of_cases() {
        assert_eq!(patch_of("26.10.1"), "26.10");
        assert_eq!(patch_of("26.10.512.3344"), "26.10");
        assert_eq!(patch_of("26.10"), "26.10");
    }

    #[test]
    fn classify_items_kinds() {
        let j: Value = serde_json::from_str(include_str!("../tests/fixtures/items.json")).unwrap();
        let k = classify_items(&j);
        assert_eq!(k[&3020], ItemKind::Boots);
        assert_eq!(k[&1001], ItemKind::Other); // base boots < 900g
        for id in [6655, 4645, 3089, 3157] {
            assert_eq!(k[&id], ItemKind::Legendary, "{id}");
        }
        for id in [1056, 2003, 1052, 2140, 9999] {
            assert_eq!(k[&id], ItemKind::Other, "{id}");
        }
        assert!(classify_items(&json!(null)).is_empty());
    }
}
