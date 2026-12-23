//! ARAM and Flex next to the solo crawl: a capped part of the crawler's calls,
//! spent on the player the solo crawl has just read.

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::Ordering;
use std::sync::Mutex;
use std::time::Duration;

use hpl_shared::GameMode;
use tokio::time::Instant;

use super::crawler::{is_auth, is_rate_limited, other_platform, CrawlError, Crawler};
use crate::ddragon::ItemKind;
use crate::modes::{read_match, ModeMatch};
use crate::riot::client::{RiotApi, RiotError};
use crate::riot::rate_limiter::Limit;

/// Part of each window the background work may use (the rate limiter's).
const BACKGROUND_PERCENT: u64 = 70;

/// The crawler's calls of the last window, and how many may still go to
/// ARAM and Flex: at most `share` percent of them, and never more than that
/// percent of the background quota.
pub struct ModeBudget {
    share: usize,
    cap: usize,
    window: Duration,
    /// Time of each call, and whether it was an ARAM or Flex one.
    calls: Mutex<VecDeque<(Instant, bool)>>,
}

impl ModeBudget {
    pub fn new(share: u32, limits: &[Limit]) -> Self {
        // The window that paces the crawl: the fewest calls per second.
        let slowest = limits
            .iter()
            .min_by_key(|l| u64::from(l.count) * 1_000_000 / l.seconds.max(1));
        let (count, seconds) = slowest.map_or((0, 1), |l| (u64::from(l.count), l.seconds));
        let background = count * BACKGROUND_PERCENT / 100;
        let budget = Self {
            share: share as usize,
            cap: usize::try_from(background * u64::from(share) / 100).unwrap_or(0),
            window: Duration::from_secs(seconds),
            calls: Mutex::new(VecDeque::new()),
        };
        if budget.never_spends() {
            tracing::warn!(
                "MODES_SHARE_PERCENT={share} ne donne aucun appel avec ces RATE_LIMITS : \
                 ARAM et Flex ne seront pas collectés"
            );
        }
        budget
    }

    fn recent(&self) -> std::sync::MutexGuard<'_, VecDeque<(Instant, bool)>> {
        let mut calls = self.calls.lock().unwrap_or_else(|e| e.into_inner());
        while calls
            .front()
            .is_some_and(|(t, _)| t.elapsed() >= self.window)
        {
            calls.pop_front();
        }
        calls
    }

    /// A share asked for, but too small for a single call per window.
    pub fn never_spends(&self) -> bool {
        self.share > 0 && self.cap == 0
    }

    /// A solo crawl or seed call.
    pub fn note_solo(&self) {
        if self.cap > 0 {
            self.recent().push_back((Instant::now(), false));
        }
    }

    /// Books one ARAM or Flex call if the budget allows it.
    pub fn try_spend(&self) -> bool {
        let mut calls = self.recent();
        let modes = calls.iter().filter(|c| c.1).count();
        let allowed = modes < self.cap && (modes + 1) * 100 <= self.share * (calls.len() + 1);
        if allowed {
            calls.push_back((Instant::now(), true));
        }
        allowed
    }
}

/// Games listed and not read yet, with their queue.
pub(super) type Batch = (GameMode, VecDeque<String>);

/// Queues of the successive lists: two ARAM for one Flex.
const TURNS: [GameMode; 3] = [GameMode::Aram, GameMode::Aram, GameMode::Flex];

impl<R: RiotApi> Crawler<R> {
    /// One call per unknown game while the budget allows, never a timeline.
    /// The games of a list are all read, over as many passes as it takes,
    /// before the next list (of the player just crawled) is asked for. A
    /// failure here never fails the solo crawl; a 429 or a refused key ends
    /// the pass.
    pub(super) async fn modes_pass(
        &self,
        puuid: &str,
        allowed: &[String],
        items: &HashMap<u32, ItemKind>,
        start_s: i64,
    ) {
        if let Err(e) = self.collect_mode(puuid, allowed, items, start_s).await {
            match &e {
                CrawlError::Riot(r) => self.note(r),
                _ => tracing::error!("ARAM/Flex : {}", crate::error_chain(&e)),
            }
        }
    }

    fn count_mode_call(&self, mode: GameMode) {
        let counter = match mode {
            GameMode::Aram => &self.counters.aram_calls,
            GameMode::Flex => &self.counters.flex_calls,
        };
        counter.fetch_add(1, Ordering::Relaxed);
    }

    fn pending(&self) -> std::sync::MutexGuard<'_, Option<Batch>> {
        self.mode_pending.lock().unwrap_or_else(|e| e.into_inner())
    }

    async fn collect_mode(
        &self,
        puuid: &str,
        allowed: &[String],
        items: &HashMap<u32, ItemKind>,
        start_s: i64,
    ) -> Result<(), CrawlError> {
        let left = self.pending().take();
        let (mode, mut ids) = match left {
            Some(batch) => batch,
            None => {
                if !self.mode_budget.try_spend() {
                    return Ok(());
                }
                let mode = TURNS[self.mode_turn.fetch_add(1, Ordering::Relaxed) % TURNS.len()];
                self.count_mode_call(mode);
                let ids = self
                    .riot
                    .mode_match_ids(puuid, mode.queue_id(), start_s)
                    .await?;
                (mode, ids.into())
            }
        };
        let mut stopped = None;
        while let Some(id) = ids.front() {
            if !other_platform(id, &self.cfg.platform) && !self.repo.has_mode_match(id)? {
                if !self.mode_budget.try_spend() {
                    break;
                }
                self.count_mode_call(mode);
                match self.riot.get_match(id).await {
                    Ok(m) => {
                        let game = read_match(&m, mode, allowed, items);
                        self.repo.record_mode_match(id, mode, &game)?;
                    }
                    // Kept at the front: read at a later pass.
                    Err(e) if stops(&e) => {
                        stopped = Some(e);
                        break;
                    }
                    Err(e @ RiotError::Http { status: 404, .. }) => {
                        tracing::warn!("match {id} ignoré : {}", crate::error_chain(&e));
                        let gone = ModeMatch {
                            patch: String::new(),
                            created: start_s * 1000,
                            players: None,
                        };
                        self.repo.record_mode_match(id, mode, &gone)?;
                    }
                    // Server error or timeout: not recorded, so that a later
                    // list can bring the game back.
                    Err(e) => {
                        tracing::warn!("match {id} non lu : {}", crate::error_chain(&e))
                    }
                }
            }
            ids.pop_front();
        }
        if !ids.is_empty() {
            *self.pending() = Some((mode, ids));
        }
        stopped.map_or(Ok(()), |e| Err(e.into()))
    }
}

fn stops(e: &RiotError) -> bool {
    is_auth(e) || is_rate_limited(e)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn limits() -> Vec<Limit> {
        vec![
            Limit {
                count: 20,
                seconds: 1,
            },
            Limit {
                count: 100,
                seconds: 120,
            },
        ]
    }

    #[tokio::test(start_paused = true)]
    async fn never_more_than_seven_per_two_minutes_nor_a_tenth_of_the_calls() {
        let budget = ModeBudget::new(10, &limits());
        let mut calls: Vec<(Instant, bool)> = Vec::new();
        // Ten minutes: a solo call every 2 s (about the crawler's pace), and
        // the modes asking after each.
        for _ in 0..300 {
            budget.note_solo();
            calls.push((Instant::now(), false));
            while budget.try_spend() {
                calls.push((Instant::now(), true));
            }
            tokio::time::advance(Duration::from_secs(2)).await;
        }
        for (i, (from, _)) in calls.iter().enumerate() {
            let modes = calls[i..]
                .iter()
                .take_while(|(t, _)| t.duration_since(*from) < Duration::from_secs(120))
                .filter(|c| c.1)
                .count();
            assert!(modes <= 7, "{modes}");
        }
        let modes = calls.iter().filter(|c| c.1).count();
        assert!(modes * 10 <= calls.len(), "{modes}/{}", calls.len());
        // Ten minutes are five windows: the share is really used.
        assert!(modes >= 25, "{modes}");
    }

    #[tokio::test(start_paused = true)]
    async fn an_idle_crawler_and_a_zero_share_spend_nothing() {
        assert!(!ModeBudget::new(10, &limits()).try_spend());
        let off = ModeBudget::new(0, &limits());
        for _ in 0..500 {
            off.note_solo();
        }
        assert!(!off.try_spend());
    }

    #[tokio::test(start_paused = true)]
    async fn a_share_too_small_to_ever_spend_is_reported() {
        let one = ModeBudget::new(1, &limits());
        assert!(one.never_spends());
        for _ in 0..70 {
            one.note_solo();
        }
        assert!(!one.try_spend());
        assert!(!ModeBudget::new(2, &limits()).never_spends());
        assert!(!ModeBudget::new(0, &limits()).never_spends());
    }
}
