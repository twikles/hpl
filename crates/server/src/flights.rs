//! One computation at a time per request: the others wait for its answer.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use tokio::sync::OwnedMutexGuard;

use crate::tierlist::TtlCache;

/// One turn per key. The holder computes; those who queued behind it find the
/// answer in the cache.
#[derive(Default)]
pub struct Flights(Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>);

impl Flights {
    pub async fn turn(&self, key: &str) -> OwnedMutexGuard<()> {
        let gate = {
            let mut map = self.0.lock().unwrap_or_else(|e| e.into_inner());
            // A gate nobody holds or waits for is only referenced by the map.
            map.retain(|_, g| Arc::strong_count(g) > 1);
            map.entry(key.to_string()).or_default().clone()
        };
        gate.lock_owned().await
    }
}

impl<V: Send + Sync + 'static> TtlCache<V> {
    /// The cached answer, or the result of `compute` (run off the async
    /// workers). `None` is not kept.
    pub async fn get_or_compute<E, F>(&self, key: String, compute: F) -> Result<Option<Arc<V>>, E>
    where
        F: FnOnce() -> Result<Option<V>, E> + Send + 'static,
        E: From<tokio::task::JoinError> + Send + 'static,
    {
        if let Some(hit) = self.get(&key) {
            return Ok(Some(hit));
        }
        let turn = self.flights().turn(&key).await;
        if let Some(hit) = self.get(&key) {
            return Ok(Some(hit));
        }
        let cache = self.clone();
        tokio::task::spawn_blocking(move || {
            // Held, and the answer stored, even if the caller has left.
            let _turn = turn;
            let out = compute()?.map(Arc::new);
            if let Some(v) = &out {
                cache.put(key, v.clone());
            }
            Ok(out)
        })
        .await?
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::Duration;
    use tokio::task::JoinError;

    fn slow(
        runs: &Arc<AtomicUsize>,
        answer: u32,
    ) -> impl FnOnce() -> Result<Option<u32>, JoinError> + Send + 'static {
        let runs = runs.clone();
        move || {
            runs.fetch_add(1, Ordering::SeqCst);
            std::thread::sleep(Duration::from_millis(200));
            Ok(Some(answer))
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn identical_requests_at_once_are_computed_once() {
        let cache = Arc::new(TtlCache::<u32>::default());
        let runs = Arc::new(AtomicUsize::new(0));
        let calls: Vec<_> = (0..10)
            .map(|_| {
                let (cache, compute) = (cache.clone(), slow(&runs, 7));
                tokio::spawn(async move { cache.get_or_compute("k".into(), compute).await })
            })
            .collect();
        for c in calls {
            assert_eq!(c.await.unwrap().unwrap().as_deref(), Some(&7));
        }
        assert_eq!(runs.load(Ordering::SeqCst), 1);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_caller_that_leaves_still_fills_the_cache() {
        let cache = Arc::new(TtlCache::<u32>::default());
        let runs = Arc::new(AtomicUsize::new(0));
        let gone = {
            let (cache, compute) = (cache.clone(), slow(&runs, 7));
            tokio::spawn(async move { cache.get_or_compute("k".into(), compute).await })
        };
        tokio::time::sleep(Duration::from_millis(50)).await;
        gone.abort();
        let next = cache.get_or_compute("k".into(), slow(&runs, 8)).await;
        assert_eq!(next.unwrap().as_deref(), Some(&7));
        assert_eq!(runs.load(Ordering::SeqCst), 1);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn other_requests_do_not_wait_and_a_miss_is_not_kept() {
        let cache = TtlCache::<u32>::default();
        let runs = Arc::new(AtomicUsize::new(0));
        let started = std::time::Instant::now();
        let (a, b) = tokio::join!(
            cache.get_or_compute("a".into(), slow(&runs, 1)),
            cache.get_or_compute("b".into(), slow(&runs, 2)),
        );
        assert!(started.elapsed() < Duration::from_millis(350));
        assert_eq!((*a.unwrap().unwrap(), *b.unwrap().unwrap()), (1, 2));
        let none = cache
            .get_or_compute("c".into(), || Ok::<_, JoinError>(None))
            .await;
        assert_eq!(none.unwrap(), None);
        assert!(cache.get("c").is_none());
    }
}
