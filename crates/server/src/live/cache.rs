//! Small TTL cache with a hard cap on its size: when full, the oldest
//! entries go first, so a stream of distinct players cannot grow it forever.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub struct BoundedTtl<V> {
    entries: Mutex<HashMap<String, (Instant, Arc<V>)>>,
    ttl: Duration,
    max: usize,
}

impl<V> BoundedTtl<V> {
    pub fn new(ttl: Duration, max: usize) -> Self {
        Self {
            entries: Mutex::new(HashMap::new()),
            ttl,
            max: max.max(1),
        }
    }

    /// A hit never extends the entry's life.
    pub fn get(&self, key: &str) -> Option<Arc<V>> {
        let map = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        map.get(key)
            .filter(|(at, _)| at.elapsed() < self.ttl)
            .map(|(_, v)| v.clone())
    }

    /// Stores `value`; expired entries are dropped, then the oldest ones
    /// until there is room.
    pub fn put(&self, key: String, value: Arc<V>) {
        let mut map = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        map.retain(|_, (at, _)| at.elapsed() < self.ttl);
        while map.len() >= self.max && !map.contains_key(&key) {
            let Some(oldest) = map
                .iter()
                .min_by_key(|(_, (at, _))| *at)
                .map(|(k, _)| k.clone())
            else {
                break;
            };
            map.remove(&oldest);
        }
        map.insert(key, (Instant::now(), value));
    }

    pub fn len(&self) -> usize {
        self.entries.lock().unwrap_or_else(|e| e.into_inner()).len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn size_is_capped_and_the_oldest_go_first() {
        let c: BoundedTtl<u32> = BoundedTtl::new(Duration::from_secs(60), 3);
        for i in 0..3u32 {
            c.put(format!("k{i}"), Arc::new(i));
            std::thread::sleep(Duration::from_millis(2));
        }
        c.put("k3".into(), Arc::new(3));
        assert_eq!(c.len(), 3);
        assert!(c.get("k0").is_none(), "the oldest was evicted");
        assert!(c.get("k1").is_some() && c.get("k3").is_some());
        // Overwriting a key never evicts another one.
        c.put("k3".into(), Arc::new(33));
        assert_eq!((c.len(), *c.get("k3").unwrap()), (3, 33));
        for i in 0..1000u32 {
            c.put(format!("x{i}"), Arc::new(i));
        }
        assert_eq!(c.len(), 3);
    }

    #[test]
    fn expired_entries_are_not_served() {
        let c: BoundedTtl<u32> = BoundedTtl::new(Duration::from_millis(20), 10);
        c.put("a".into(), Arc::new(1));
        std::thread::sleep(Duration::from_millis(40));
        assert!(c.get("a").is_none());
    }
}
