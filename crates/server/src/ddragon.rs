use std::collections::HashMap;
use std::future::Future;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use hpl_shared::PatchChanges;
use serde_json::Value;

use crate::patch_diff::{diff_champions, diff_items};

const DEFAULT_BASE: &str = "https://ddragon.leagueoflegends.com";
/// Largest Data Dragon body read (the biggest real file is under 1 MB).
const MAX_BODY: u64 = 20 * 1024 * 1024;

#[derive(Debug, thiserror::Error)]
pub enum DdragonError {
    #[error(transparent)]
    Http(#[from] reqwest::Error),
    #[error("réponse Data Dragon trop volumineuse")]
    TooLarge,
    #[error("réponse Data Dragon invalide : {0}")]
    Malformed(&'static str),
}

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

/// First entry of `versions.json`; an error when it is not a non-empty string.
fn newest(versions: &Value) -> Result<&str, DdragonError> {
    versions[0]
        .as_str()
        .filter(|v| !v.is_empty())
        .ok_or(DdragonError::Malformed("versions.json"))
}

fn patch_key(p: &str) -> (u32, u32) {
    let mut it = p.split('.').map(|x| x.parse::<u32>().unwrap_or(0));
    (it.next().unwrap_or(0), it.next().unwrap_or(0))
}

/// "26.10.1" | "26.10.512.3344" -> "26.10".
pub fn patch_of(version: &str) -> String {
    version.split('.').take(2).collect::<Vec<_>>().join(".")
}

struct Cached<T> {
    fetched_at: Instant,
    value: T,
}

#[derive(Default)]
struct Cache {
    version: Option<Cached<String>>,
    items: Option<Cached<Arc<HashMap<u32, ItemKind>>>>,
    changes: Option<Cached<Arc<PatchChanges>>>,
}

/// Data Dragon client with a 6 h in-memory cache. Requests time out, the
/// cache lock is never held across a request, and once an entry expires a
/// failed refresh serves the stale value instead of an error.
pub struct DDragon {
    base: String,
    http: reqwest::Client,
    ttl: Duration,
    cache: Mutex<Cache>,
    /// Held while the patch changes are rebuilt, so that concurrent requests
    /// after an expiry download the four files once.
    changes_lock: tokio::sync::Mutex<()>,
}

impl DDragon {
    pub const CACHE_TTL: Duration = Duration::from_secs(6 * 3600);
    pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
    pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);

    pub fn new(base: Option<String>) -> Self {
        Self::with_config(
            base,
            Self::CACHE_TTL,
            Some(Self::REQUEST_TIMEOUT),
            Some(Self::CONNECT_TIMEOUT),
        )
    }

    /// Test knob. `None` timeouts are only for tests running on paused tokio
    /// time, where a pending timeout would fire while waiting on real I/O.
    #[doc(hidden)]
    pub fn with_config(
        base: Option<String>,
        ttl: Duration,
        timeout: Option<Duration>,
        connect_timeout: Option<Duration>,
    ) -> Self {
        let base = base.unwrap_or_else(|| DEFAULT_BASE.to_string());
        let mut builder = reqwest::Client::builder();
        if let Some(t) = timeout {
            builder = builder.timeout(t);
        }
        if let Some(t) = connect_timeout {
            builder = builder.connect_timeout(t);
        }
        let http = builder.build().unwrap_or_else(|e| {
            // Static options: should not fail. Fall back rather than panic.
            tracing::error!("failed to build ddragon http client: {e}");
            reqwest::Client::default()
        });
        Self {
            base: base.trim_end_matches('/').to_string(),
            http,
            ttl,
            cache: Mutex::new(Cache::default()),
            changes_lock: tokio::sync::Mutex::new(()),
        }
    }

    fn cache(&self) -> MutexGuard<'_, Cache> {
        self.cache.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// A JSON body of at most [`MAX_BODY`] bytes (checked on the announced
    /// length, then while reading).
    async fn get_json(&self, path: &str) -> Result<Value, DdragonError> {
        let mut resp = self
            .http
            .get(format!("{}{path}", self.base))
            .send()
            .await?
            .error_for_status()?;
        if resp.content_length().is_some_and(|n| n > MAX_BODY) {
            return Err(DdragonError::TooLarge);
        }
        let mut body: Vec<u8> = Vec::new();
        while let Some(chunk) = resp.chunk().await? {
            if body.len() as u64 + chunk.len() as u64 > MAX_BODY {
                return Err(DdragonError::TooLarge);
            }
            body.extend_from_slice(&chunk);
        }
        serde_json::from_slice(&body).map_err(|_| DdragonError::Malformed("JSON illisible"))
    }

    /// Returns the cached value while fresh; otherwise runs `fetch` (without
    /// holding the lock) and stores the result. If `fetch` fails and an
    /// expired value exists, that stale value is returned.
    async fn cached<T, F, Fut>(
        &self,
        what: &str,
        slot: fn(&mut Cache) -> &mut Option<Cached<T>>,
        fetch: F,
    ) -> Result<T, DdragonError>
    where
        T: Clone,
        F: FnOnce() -> Fut,
        Fut: Future<Output = Result<T, DdragonError>>,
    {
        let stale = {
            let mut cache = self.cache();
            match slot(&mut cache) {
                Some(c) if c.fetched_at.elapsed() < self.ttl => return Ok(c.value.clone()),
                Some(c) => Some(c.value.clone()),
                None => None,
            }
        };
        match fetch().await {
            Ok(value) => {
                *slot(&mut self.cache()) = Some(Cached {
                    fetched_at: Instant::now(),
                    value: value.clone(),
                });
                Ok(value)
            }
            Err(e) => match stale {
                Some(value) => {
                    tracing::warn!(
                        "ddragon {what} refresh failed, serving stale value: {}",
                        crate::error_chain(&e)
                    );
                    Ok(value)
                }
                None => Err(e),
            },
        }
    }

    async fn latest_version(&self) -> Result<String, DdragonError> {
        self.cached(
            "versions",
            |c| &mut c.version,
            || async {
                let versions = self.get_json("/api/versions.json").await?;
                newest(&versions).map(str::to_string)
            },
        )
        .await
    }

    pub async fn current_patch(&self) -> Result<String, DdragonError> {
        Ok(patch_of(&self.latest_version().await?))
    }

    /// Newest version of the patch before `current` (versions come newest
    /// first), or `None` when the list holds no older patch.
    fn previous_version(versions: &Value, current: &str) -> Option<String> {
        let cur = patch_of(current);
        versions
            .as_array()?
            .iter()
            .filter_map(Value::as_str)
            .find(|v| {
                let p = patch_of(v);
                p != cur && patch_key(&p) < patch_key(&cur)
            })
            .map(str::to_string)
    }

    /// Base-stat and item differences between the current patch and the
    /// previous one (Data Dragon only, cached like the rest). Empty lists
    /// when no previous version exists.
    pub async fn patch_changes(&self) -> Result<Arc<PatchChanges>, DdragonError> {
        // `cached` re-reads the entry: a waiter finds the fresh value.
        let _one_refresh = self.changes_lock.lock().await;
        self.cached(
            "patch changes",
            |c| &mut c.changes,
            || async {
                let versions = self.get_json("/api/versions.json").await?;
                let current = newest(&versions)?.to_string();
                let patch = patch_of(&current);
                let Some(previous) = Self::previous_version(&versions, &current) else {
                    return Ok(Arc::new(PatchChanges {
                        patch,
                        previous_patch: None,
                        champions: Vec::new(),
                        items: Vec::new(),
                    }));
                };
                let file = |v: &str, name: &str| format!("/cdn/{v}/data/fr_FR/{name}.json");
                let paths = [
                    file(&previous, "champion"),
                    file(&current, "champion"),
                    file(&previous, "item"),
                    file(&current, "item"),
                ];
                let (pc, cc, pi, ci) = tokio::try_join!(
                    self.get_json(&paths[0]),
                    self.get_json(&paths[1]),
                    self.get_json(&paths[2]),
                    self.get_json(&paths[3]),
                )?;
                Ok(Arc::new(PatchChanges {
                    patch,
                    previous_patch: Some(patch_of(&previous)),
                    champions: diff_champions(&pc, &cc),
                    items: diff_items(&pi, &ci),
                }))
            },
        )
        .await
    }

    pub async fn items(&self) -> Result<Arc<HashMap<u32, ItemKind>>, DdragonError> {
        self.cached(
            "items",
            |c| &mut c.items,
            || async {
                let version = self.latest_version().await?;
                let json = self
                    .get_json(&format!("/cdn/{version}/data/fr_FR/item.json"))
                    .await?;
                Ok(Arc::new(classify_items(&json)))
            },
        )
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn previous_version_is_the_newest_of_an_older_patch() {
        let v = json!(["26.10.2", "26.10.1", "26.9.1", "26.8.1"]);
        assert_eq!(
            DDragon::previous_version(&v, "26.10.2").as_deref(),
            Some("26.9.1")
        );
        assert_eq!(DDragon::previous_version(&v, "26.8.1"), None);
        assert_eq!(DDragon::previous_version(&json!([]), "26.10.1"), None);
        // Season change: 27.1 follows 26.24.
        let v = json!(["27.1.1", "26.24.1"]);
        assert_eq!(
            DDragon::previous_version(&v, "27.1.1").as_deref(),
            Some("26.24.1")
        );
    }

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
