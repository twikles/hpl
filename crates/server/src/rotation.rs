//! Free champion rotation (champion-v3), cached for 24 hours: at most one
//! Riot call per day. A failed refresh serves the stale rotation; without any
//! stored rotation a failure is not retried for [`RETRY_AFTER`].

use std::future::Future;
use std::sync::Mutex;
use std::time::Duration;

use futures_util::future::BoxFuture;
use hpl_shared::ChampionRotation;
use tokio::time::Instant;

use crate::riot::client::{RiotClient, RiotError, RotationDto};

pub const ROTATION_TTL: Duration = Duration::from_secs(24 * 3600);
/// Pause after a failed call when nothing is cached yet.
pub const RETRY_AFTER: Duration = Duration::from_secs(5 * 60);

/// What the service needs from Riot.
pub trait RotationApi: Send + Sync {
    fn rotation(&self) -> impl Future<Output = Result<RotationDto, RiotError>> + Send;
}

impl RotationApi for RiotClient {
    async fn rotation(&self) -> Result<RotationDto, RiotError> {
        self.champion_rotation().await
    }
}

/// The route's view of the service (object-safe, so the router is not generic).
pub trait RotationQueries: Send + Sync {
    fn rotation(&self) -> BoxFuture<'_, Result<ChampionRotation, RiotError>>;
}

#[derive(Default)]
struct State {
    cached: Option<(Instant, ChampionRotation)>,
    failed_at: Option<Instant>,
}

pub struct RotationService<R> {
    riot: R,
    state: Mutex<State>,
    /// Held during a refresh: concurrent requests wait for it instead of
    /// each calling Riot.
    refreshing: tokio::sync::Mutex<()>,
}

impl<R: RotationApi> RotationService<R> {
    pub fn new(riot: R) -> Self {
        Self {
            riot,
            state: Mutex::new(State::default()),
            refreshing: tokio::sync::Mutex::new(()),
        }
    }

    fn fresh(&self) -> Option<ChampionRotation> {
        let s = self.state.lock().unwrap_or_else(|e| e.into_inner());
        s.cached
            .as_ref()
            .filter(|(at, _)| at.elapsed() < ROTATION_TTL)
            .map(|(_, r)| r.clone())
    }

    pub async fn get(&self) -> Result<ChampionRotation, RiotError> {
        if let Some(hit) = self.fresh() {
            return Ok(hit);
        }
        let _one_at_a_time = self.refreshing.lock().await;
        // Another request may have refreshed while this one waited.
        if let Some(hit) = self.fresh() {
            return Ok(hit);
        }
        let stale = {
            let s = self.state.lock().unwrap_or_else(|e| e.into_inner());
            if s.cached.is_none() && s.failed_at.is_some_and(|t| t.elapsed() < RETRY_AFTER) {
                return Err(RiotError::Http {
                    status: 503,
                    retry_after: None,
                });
            }
            s.cached.as_ref().map(|(_, r)| r.clone())
        };
        // An answer with both lists empty is not a rotation: treated as a failure.
        let answer = self.riot.rotation().await.and_then(|dto| {
            if dto.free_champion_ids.is_empty() && dto.free_champion_ids_for_new_players.is_empty()
            {
                Err(RiotError::Http {
                    status: 502,
                    retry_after: None,
                })
            } else {
                Ok(dto)
            }
        });
        match answer {
            Ok(dto) => {
                let rotation = ChampionRotation {
                    free_champion_ids: dto.free_champion_ids,
                    free_champion_ids_for_new_players: dto.free_champion_ids_for_new_players,
                    max_new_player_level: dto.max_new_player_level,
                };
                let mut s = self.state.lock().unwrap_or_else(|e| e.into_inner());
                s.cached = Some((Instant::now(), rotation.clone()));
                s.failed_at = None;
                Ok(rotation)
            }
            Err(e) => {
                let mut s = self.state.lock().unwrap_or_else(|e| e.into_inner());
                match stale {
                    Some(old) => {
                        // Keep serving it, and wait before the next attempt.
                        tracing::warn!("rotation gratuite : {e}, valeur périmée servie");
                        // Age it so that it is fresh for `RETRY_AFTER` only.
                        let at = Instant::now()
                            .checked_sub(ROTATION_TTL - RETRY_AFTER)
                            .unwrap_or_else(Instant::now);
                        s.cached = Some((at, old.clone()));
                        Ok(old)
                    }
                    None => {
                        tracing::warn!("rotation gratuite : {}", crate::error_chain(&e));
                        s.failed_at = Some(Instant::now());
                        Err(e)
                    }
                }
            }
        }
    }
}

impl<R: RotationApi + 'static> RotationQueries for RotationService<R> {
    fn rotation(&self) -> BoxFuture<'_, Result<ChampionRotation, RiotError>> {
        Box::pin(self.get())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::Arc;

    #[derive(Default)]
    struct Fake {
        calls: AtomicU32,
        fail: Mutex<bool>,
        empty: Mutex<bool>,
    }

    impl RotationApi for Arc<Fake> {
        async fn rotation(&self) -> Result<RotationDto, RiotError> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            // Suspends, so that concurrent requests really overlap.
            tokio::time::sleep(Duration::from_millis(50)).await;
            if *self.empty.lock().unwrap() {
                return Ok(RotationDto::default());
            }
            if *self.fail.lock().unwrap() {
                return Err(RiotError::Http {
                    status: 500,
                    retry_after: None,
                });
            }
            Ok(RotationDto {
                free_champion_ids: vec![1, 2, 3],
                free_champion_ids_for_new_players: vec![4, 5],
                max_new_player_level: 10,
            })
        }
    }

    fn service() -> (Arc<Fake>, RotationService<Arc<Fake>>) {
        let fake = Arc::new(Fake::default());
        (fake.clone(), RotationService::new(fake))
    }

    #[test]
    fn riot_and_community_field_names_both_parse() {
        let riot: RotationDto = serde_json::from_str(
            r#"{"freeChampionIds":[1,2],"freeChampionIdsForNewPlayers":[3],"maxNewPlayerLevel":10}"#,
        )
        .unwrap();
        let community: RotationDto =
            serde_json::from_str(r#"{"sr":[1,2],"newplayer":[3]}"#).unwrap();
        assert_eq!(riot.free_champion_ids, community.free_champion_ids);
        assert_eq!(riot.max_new_player_level, 10);
        assert_eq!(community.free_champion_ids_for_new_players, [3]);
        assert_eq!(
            serde_json::from_str::<RotationDto>("{}").unwrap(),
            RotationDto::default()
        );
    }

    #[tokio::test(start_paused = true)]
    async fn one_riot_call_per_day() {
        let (fake, svc) = service();
        let a = svc.get().await.unwrap();
        assert_eq!(a.free_champion_ids, [1, 2, 3]);
        assert_eq!(a.free_champion_ids_for_new_players, [4, 5]);
        assert_eq!(a.max_new_player_level, 10);
        tokio::time::advance(ROTATION_TTL - Duration::from_secs(1)).await;
        svc.get().await.unwrap();
        assert_eq!(fake.calls.load(Ordering::SeqCst), 1);
        tokio::time::advance(Duration::from_secs(2)).await;
        svc.get().await.unwrap();
        assert_eq!(fake.calls.load(Ordering::SeqCst), 2);
    }

    #[tokio::test(start_paused = true)]
    async fn concurrent_requests_share_one_call() {
        let (fake, svc) = service();
        let (a, b, c) = tokio::join!(svc.get(), svc.get(), svc.get());
        assert!(a.is_ok() && b.is_ok() && c.is_ok());
        assert_eq!(fake.calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn an_empty_rotation_is_an_error_and_is_not_cached() {
        let (fake, svc) = service();
        *fake.empty.lock().unwrap() = true;
        assert!(svc.get().await.is_err());
        assert!(svc.fresh().is_none());
        // With a good rotation cached, an empty refresh keeps serving it.
        *fake.empty.lock().unwrap() = false;
        tokio::time::advance(RETRY_AFTER + Duration::from_secs(1)).await;
        svc.get().await.unwrap();
        *fake.empty.lock().unwrap() = true;
        tokio::time::advance(ROTATION_TTL + Duration::from_secs(1)).await;
        assert_eq!(svc.get().await.unwrap().free_champion_ids, [1, 2, 3]);
    }

    #[tokio::test(start_paused = true)]
    async fn a_failed_refresh_serves_the_stale_rotation_and_waits_before_retrying() {
        let (fake, svc) = service();
        svc.get().await.unwrap();
        *fake.fail.lock().unwrap() = true;
        tokio::time::advance(ROTATION_TTL + Duration::from_secs(1)).await;
        assert_eq!(svc.get().await.unwrap().free_champion_ids, [1, 2, 3]);
        assert_eq!(fake.calls.load(Ordering::SeqCst), 2);
        // Not retried at once, nor before the pause is over.
        svc.get().await.unwrap();
        assert_eq!(fake.calls.load(Ordering::SeqCst), 2);
        tokio::time::advance(RETRY_AFTER + Duration::from_secs(1)).await;
        svc.get().await.unwrap();
        assert_eq!(fake.calls.load(Ordering::SeqCst), 3);
    }

    #[tokio::test(start_paused = true)]
    async fn failure_without_cache_is_an_error_not_retried_for_five_minutes() {
        let (fake, svc) = service();
        *fake.fail.lock().unwrap() = true;
        assert!(svc.get().await.is_err());
        assert!(svc.get().await.is_err());
        assert_eq!(fake.calls.load(Ordering::SeqCst), 1);
        *fake.fail.lock().unwrap() = false;
        tokio::time::advance(RETRY_AFTER + Duration::from_secs(1)).await;
        assert!(svc.get().await.is_ok());
        assert_eq!(fake.calls.load(Ordering::SeqCst), 2);
    }
}
