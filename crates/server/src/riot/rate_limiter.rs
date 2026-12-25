use std::collections::VecDeque;
use std::sync::Mutex;
use tokio::time::{sleep_until, Duration, Instant};

pub use crate::config::Limit;

/// Who is asking. Interactive requests (a player opening a profile) go ahead
/// of background ones (the crawler) sharing the same Riot key.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Priority {
    #[default]
    Background,
    Interactive,
    /// Background work that can take hours (the season import): same share
    /// and pacing as `Background`, but while other background requests want
    /// slots too it takes at most one in [`BULK_EVERY`].
    Bulk,
}

/// How often a background request re-checks while interactive ones wait.
const YIELD_POLL: Duration = Duration::from_millis(50);
/// Bulk's share of the background slots while others use them: one in three.
const BULK_EVERY: u32 = 3;
/// A background request let through this recently means its sender is still at work.
const BACKGROUND_BUSY_FOR: Duration = Duration::from_secs(10);

struct State {
    limits: Vec<(Limit, VecDeque<Instant>)>,
    paused_until: Option<Instant>,
    /// Interactive requests currently waiting in [`RateLimiter::acquire_as`].
    interactive_waiting: usize,
    /// When the last background request was let through (for pacing).
    last_background: Option<Instant>,
    /// `Background` requests (bulk aside) waiting, and when one was last let through.
    background_waiting: usize,
    last_plain_background: Option<Instant>,
    last_bulk: Option<Instant>,
    /// Instants of the requests let through in the last hour, per priority.
    background_calls: VecDeque<Instant>,
    interactive_calls: VecDeque<Instant>,
    key_refused_since: Option<i64>,
}

/// Window of the per-priority request counters.
const USAGE_WINDOW: Duration = Duration::from_secs(3600);

/// Requests let through in the last hour, per priority.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Usage {
    pub background: u64,
    pub interactive: u64,
}

fn drop_older(calls: &mut VecDeque<Instant>, now: Instant) {
    while calls
        .front()
        .is_some_and(|t| now.duration_since(*t) >= USAGE_WINDOW)
    {
        calls.pop_front();
    }
}

/// Share of every window that background requests may use (85 %). The other
/// 15 % (3/1 s, 15/120 s with the personal key) stays free for the player.
const BACKGROUND_SHARE_PERCENT: u32 = 85;

/// Share of every window beyond which keyless requests get nothing (90 %):
/// what is left is for key holders. Above the background share, so a busy
/// crawler does not shut them out.
const GUEST_SHARE_PERCENT: u32 = 90;
/// How often a waiting keyless request looks for a free slot.
const GUEST_POLL: Duration = Duration::from_millis(250);

/// Slots of a window available to background requests.
fn background_cap(count: u32) -> usize {
    ((count * BACKGROUND_SHARE_PERCENT / 100) as usize).max(1)
}

/// Forgets the requests that have left a window.
fn drop_older_than(times: &mut VecDeque<Instant>, now: Instant, window: Duration) {
    while times
        .front()
        .is_some_and(|t| now.duration_since(*t) >= window)
    {
        times.pop_front();
    }
}

/// Sliding-window limiter: one window per configured limit, plus a manual
/// pause. Interactive requests take priority over background ones: a
/// background request waits while any interactive one is queued, never uses
/// the last 15 % of a window (counting everything in it), and is paced evenly:
/// at least `window / cap` apart, so its slots leave the window steadily
/// instead of in a burst that would stall a player's request for a minute.
pub struct RateLimiter {
    state: Mutex<State>,
}

/// Counts an interactive waiter for as long as it lives (even if the waiting
/// future is dropped).
struct Waiting<'a>(&'a RateLimiter, Priority);

impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        let mut st = self.0.lock();
        let count = match self.1 {
            Priority::Interactive => &mut st.interactive_waiting,
            _ => &mut st.background_waiting,
        };
        *count = count.saturating_sub(1);
    }
}

impl RateLimiter {
    pub fn new(limits: Vec<Limit>) -> Self {
        let limits = limits.into_iter().map(|l| (l, VecDeque::new())).collect();
        RateLimiter {
            state: Mutex::new(State {
                limits,
                paused_until: None,
                interactive_waiting: 0,
                last_background: None,
                background_waiting: 0,
                last_plain_background: None,
                last_bulk: None,
                background_calls: VecDeque::new(),
                interactive_calls: VecDeque::new(),
                key_refused_since: None,
            }),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        // A poisoned lock only means another task panicked; the data is still valid.
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// What Riot's answer says of the key: 401 and 403 refuse it, a success
    /// accepts it again, any other says nothing.
    pub fn note_answer(&self, status: u16) {
        let mut st = self.lock();
        match status {
            401 | 403 => {
                st.key_refused_since
                    .get_or_insert_with(crate::ops::now_secs);
            }
            200..=299 => st.key_refused_since = None,
            _ => {}
        }
    }

    /// Epoch seconds of the first refusal since the last success.
    pub fn key_refused_since(&self) -> Option<i64> {
        self.lock().key_refused_since
    }

    /// Background acquire (the crawler).
    pub async fn acquire(&self) {
        self.acquire_as(Priority::Background).await
    }

    /// Waits until every window has room (and any pause is over), then records the request.
    pub async fn acquire_as(&self, priority: Priority) {
        let interactive = priority == Priority::Interactive;
        let _waiting = (priority != Priority::Bulk).then(|| {
            let mut st = self.lock();
            if interactive {
                st.interactive_waiting += 1;
            } else {
                st.background_waiting += 1;
            }
            drop(st);
            Waiting(self, priority)
        });
        loop {
            let wait_until = {
                let mut st = self.lock();
                let now = Instant::now();
                let mut wait: Option<Instant> = st.paused_until.filter(|p| *p > now);
                if !interactive && st.interactive_waiting > 0 {
                    wait = Some(wait.map_or(now + YIELD_POLL, |w| w.max(now + YIELD_POLL)));
                }
                let mut spacing = Duration::ZERO;
                for (limit, times) in st.limits.iter_mut() {
                    let window = Duration::from_secs(limit.seconds);
                    drop_older_than(times, now, window);
                    let cap = if interactive {
                        limit.count as usize
                    } else {
                        let cap = background_cap(limit.count);
                        spacing = spacing.max(window / cap as u32);
                        cap
                    };
                    if times.len() >= cap {
                        // The entry that leaves the window first frees the next slot.
                        let idx = times.len() - cap;
                        let free_at = times[idx] + window;
                        wait = Some(wait.map_or(free_at, |w| w.max(free_at)));
                    }
                }
                if !interactive {
                    if let Some(last) = st.last_background {
                        let next = last + spacing;
                        if next > now {
                            wait = Some(wait.map_or(next, |w| w.max(next)));
                        }
                    }
                }
                let others = st.background_waiting > 0
                    || st
                        .last_plain_background
                        .is_some_and(|t| now.duration_since(t) < BACKGROUND_BUSY_FOR);
                if priority == Priority::Bulk && others {
                    if let Some(last) = st.last_bulk {
                        let next = last + spacing * BULK_EVERY;
                        if next > now {
                            wait = Some(wait.map_or(next, |w| w.max(next)));
                        }
                    }
                }
                match wait {
                    None => {
                        if !interactive {
                            st.last_background = Some(now);
                        }
                        match priority {
                            Priority::Background => st.last_plain_background = Some(now),
                            Priority::Bulk => st.last_bulk = Some(now),
                            Priority::Interactive => {}
                        }
                        for (_, times) in st.limits.iter_mut() {
                            times.push_back(now);
                        }
                        let calls = if interactive {
                            &mut st.interactive_calls
                        } else {
                            &mut st.background_calls
                        };
                        drop_older(calls, now);
                        calls.push_back(now);
                        return;
                    }
                    Some(t) => t,
                }
            };
            sleep_until(wait_until).await;
        }
    }

    /// Takes a slot for a keyless request, waiting `max_wait` at most: it
    /// never counts as a queued player, so nobody waits behind it.
    pub async fn acquire_guest(&self, max_wait: Duration) -> bool {
        let deadline = Instant::now() + max_wait;
        while !self.try_acquire_guest() {
            if Instant::now() >= deadline {
                return false;
            }
            sleep_until(Instant::now() + GUEST_POLL).await;
        }
        true
    }

    /// A slot if one is free now: none during a pause, while a player's
    /// request is queued, or once a window is [`GUEST_SHARE_PERCENT`] used.
    fn try_acquire_guest(&self) -> bool {
        let mut st = self.lock();
        let now = Instant::now();
        if st.paused_until.is_some_and(|p| p > now) || st.interactive_waiting > 0 {
            return false;
        }
        for (limit, times) in st.limits.iter_mut() {
            drop_older_than(times, now, Duration::from_secs(limit.seconds));
            if times.len() >= (limit.count * GUEST_SHARE_PERCENT / 100) as usize {
                return false;
            }
        }
        for (_, times) in st.limits.iter_mut() {
            times.push_back(now);
        }
        drop_older(&mut st.interactive_calls, now);
        st.interactive_calls.push_back(now);
        true
    }

    /// Requests let through during the last hour, per priority.
    pub fn usage_last_hour(&self) -> Usage {
        let mut st = self.lock();
        let now = Instant::now();
        drop_older(&mut st.background_calls, now);
        drop_older(&mut st.interactive_calls, now);
        Usage {
            background: st.background_calls.len() as u64,
            interactive: st.interactive_calls.len() as u64,
        }
    }

    /// Blocks every `acquire` for `d` (e.g. after a 429 or an auth error).
    pub fn pause_for(&self, d: Duration) {
        let until = Instant::now() + d;
        let mut st = self.lock();
        st.paused_until = Some(st.paused_until.map_or(until, |p| p.max(until)));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use tokio::time::{Duration, Instant};

    #[tokio::test(start_paused = true)]
    async fn third_acquire_waits_for_window() {
        let rl = RateLimiter::new(vec![Limit {
            count: 2,
            seconds: 1,
        }]);
        let t0 = Instant::now();
        rl.acquire_as(Priority::Interactive).await;
        rl.acquire_as(Priority::Interactive).await;
        assert!(t0.elapsed() < Duration::from_millis(10));
        rl.acquire_as(Priority::Interactive).await;
        assert!(t0.elapsed() >= Duration::from_secs(1));
    }

    #[tokio::test(start_paused = true)]
    async fn usage_is_counted_per_priority_over_the_last_hour() {
        let rl = RateLimiter::new(vec![Limit {
            count: 100,
            seconds: 1,
        }]);
        rl.acquire_as(Priority::Interactive).await;
        rl.acquire_as(Priority::Interactive).await;
        rl.acquire().await;
        assert_eq!(
            rl.usage_last_hour(),
            Usage {
                background: 1,
                interactive: 2
            }
        );
        tokio::time::advance(Duration::from_secs(1800)).await;
        rl.acquire_as(Priority::Interactive).await;
        assert_eq!(rl.usage_last_hour().interactive, 3);
        // The first three calls leave the window, the fourth stays.
        tokio::time::advance(Duration::from_secs(1801)).await;
        assert_eq!(
            rl.usage_last_hour(),
            Usage {
                background: 0,
                interactive: 1
            }
        );
    }

    #[tokio::test(start_paused = true)]
    async fn guests_wait_a_little_and_leave_a_tenth_of_each_window() {
        let rl = RateLimiter::new(vec![Limit {
            count: 10,
            seconds: 120,
        }]);
        for _ in 0..9 {
            assert!(rl.try_acquire_guest());
        }
        assert!(!rl.try_acquire_guest());
        let t0 = Instant::now();
        assert!(!rl.acquire_guest(Duration::from_secs(5)).await);
        assert!(t0.elapsed() >= Duration::from_secs(5));
        let t0 = Instant::now();
        rl.acquire_as(Priority::Interactive).await;
        assert!(t0.elapsed() < Duration::from_millis(10));
        // A slot that frees within the wait is taken.
        tokio::time::advance(Duration::from_secs(113)).await;
        assert!(rl.acquire_guest(Duration::from_secs(5)).await);
        rl.pause_for(Duration::from_secs(5));
        assert!(!rl.try_acquire_guest());
    }

    #[tokio::test(start_paused = true)]
    async fn pause_for_delays_next_acquire() {
        let rl = RateLimiter::new(vec![Limit {
            count: 20,
            seconds: 1,
        }]);
        let t0 = Instant::now();
        rl.pause_for(Duration::from_secs(5));
        rl.acquire_as(Priority::Interactive).await;
        assert!(t0.elapsed() >= Duration::from_secs(5));
    }

    #[tokio::test(start_paused = true)]
    async fn long_window_is_enforced() {
        let rl = RateLimiter::new(vec![
            Limit {
                count: 20,
                seconds: 1,
            },
            Limit {
                count: 3,
                seconds: 10,
            },
        ]);
        let t0 = Instant::now();
        for _ in 0..4 {
            rl.acquire_as(Priority::Interactive).await;
        }
        assert!(t0.elapsed() >= Duration::from_secs(10));
    }

    #[tokio::test(start_paused = true)]
    async fn interactive_goes_before_a_queued_background_request() {
        let rl = Arc::new(RateLimiter::new(vec![Limit {
            count: 1,
            seconds: 1,
        }]));
        let t0 = Instant::now();
        rl.acquire().await;
        let bg = {
            let rl = rl.clone();
            tokio::spawn(async move {
                rl.acquire_as(Priority::Background).await;
                t0.elapsed()
            })
        };
        // The background request is queued first.
        for _ in 0..5 {
            tokio::task::yield_now().await;
        }
        let fg = {
            let rl = rl.clone();
            tokio::spawn(async move {
                rl.acquire_as(Priority::Interactive).await;
                t0.elapsed()
            })
        };
        let (fg, bg) = (fg.await.unwrap(), bg.await.unwrap());
        assert!(fg < Duration::from_millis(1100), "interactive at {fg:?}");
        assert!(bg >= Duration::from_secs(2), "background at {bg:?}");
    }

    fn personal_key_limits() -> Vec<Limit> {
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
    async fn background_is_paced_evenly_not_in_a_burst() {
        let rl = RateLimiter::new(personal_key_limits());
        let t0 = Instant::now();
        let mut at = Vec::new();
        for _ in 0..10 {
            rl.acquire().await;
            at.push(t0.elapsed());
        }
        // 85 slots over 120 s: one every ~1.4 s.
        for w in at.windows(2) {
            assert!(w[1] - w[0] >= Duration::from_millis(1400), "{at:?}");
        }
    }

    #[tokio::test(start_paused = true)]
    async fn background_never_exceeds_its_share_of_any_window() {
        let rl = Arc::new(RateLimiter::new(personal_key_limits()));
        let t0 = Instant::now();
        let crawler = {
            let rl = rl.clone();
            tokio::spawn(async move {
                let mut at = Vec::new();
                loop {
                    rl.acquire().await;
                    at.push(t0.elapsed());
                    if at.len() >= 400 {
                        return at;
                    }
                }
            })
        };
        let at = crawler.await.unwrap();
        for (i, start) in at.iter().enumerate() {
            let in_window = at[i..]
                .iter()
                .take_while(|t| **t < *start + Duration::from_secs(120))
                .count();
            assert!(in_window <= 85, "{in_window} calls from {start:?}");
        }
        for (i, start) in at.iter().enumerate() {
            let in_second = at[i..]
                .iter()
                .take_while(|t| **t < *start + Duration::from_secs(1))
                .count();
            assert!(in_second <= 17, "{in_second} calls in 1 s from {start:?}");
        }
    }

    /// A saturated crawler must not delay a profile (3 + 10 calls, or even a
    /// 24-call-equivalent burst) anywhere near the app's 45 s timeout.
    #[tokio::test(start_paused = true)]
    async fn profile_beats_a_saturated_crawler() {
        for offset_s in [0u64, 7, 33, 61, 119, 250] {
            let rl = Arc::new(RateLimiter::new(personal_key_limits()));
            let crawler = {
                let rl = rl.clone();
                tokio::spawn(async move {
                    loop {
                        rl.acquire().await;
                        tokio::time::sleep(Duration::from_millis(150)).await;
                    }
                })
            };
            tokio::time::sleep(Duration::from_secs(offset_s)).await;
            let t = Instant::now();
            let calls = (0..24).map(|_| rl.acquire_as(Priority::Interactive));
            futures_util::future::join_all(calls).await;
            let took = t.elapsed();
            crawler.abort();
            assert!(
                took < Duration::from_secs(15),
                "24 calls took {took:?} at offset {offset_s} s"
            );
        }
    }

    #[tokio::test(start_paused = true)]
    async fn cancelled_interactive_request_does_not_block_background() {
        let rl = Arc::new(RateLimiter::new(vec![Limit {
            count: 1,
            seconds: 1,
        }]));
        rl.acquire().await;
        let fg = {
            let rl = rl.clone();
            tokio::spawn(async move { rl.acquire_as(Priority::Interactive).await })
        };
        tokio::task::yield_now().await;
        fg.abort();
        let _ = fg.await;
        let t0 = Instant::now();
        rl.acquire().await;
        assert!(t0.elapsed() < Duration::from_millis(1100));
    }

    #[tokio::test(start_paused = true)]
    async fn background_leaves_the_last_15_percent_of_a_window_to_the_player() {
        let rl = RateLimiter::new(vec![Limit {
            count: 10,
            seconds: 10,
        }]);
        // The player used 6 slots; the crawler may only fill up to 8 in all.
        for _ in 0..6 {
            rl.acquire_as(Priority::Interactive).await;
        }
        let t0 = Instant::now();
        rl.acquire().await;
        rl.acquire().await;
        assert!(t0.elapsed() < Duration::from_secs(5));
        rl.acquire().await;
        assert!(t0.elapsed() >= Duration::from_secs(10) - Duration::from_secs(5));
        // The player still has the other 2.
        let t1 = Instant::now();
        rl.acquire_as(Priority::Interactive).await;
        assert!(t1.elapsed() < Duration::from_secs(5));
    }

    fn riot_limits() -> Vec<Limit> {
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

    /// Requests per hour of each looping priority.
    async fn hour(priorities: &[Priority]) -> Vec<u64> {
        use std::sync::atomic::{AtomicU64, Ordering};
        let rl = Arc::new(RateLimiter::new(riot_limits()));
        let counts: Vec<Arc<AtomicU64>> = priorities.iter().map(|_| Arc::default()).collect();
        let tasks: Vec<_> = priorities
            .iter()
            .zip(&counts)
            .map(|(&p, n)| {
                let (rl, n) = (rl.clone(), n.clone());
                tokio::spawn(async move {
                    loop {
                        rl.acquire_as(p).await;
                        n.fetch_add(1, Ordering::SeqCst);
                        tokio::time::sleep(Duration::from_millis(150)).await;
                    }
                })
            })
            .collect();
        tokio::time::sleep(Duration::from_secs(3600)).await;
        tasks.iter().for_each(|t| t.abort());
        counts.iter().map(|n| n.load(Ordering::SeqCst)).collect()
    }

    #[tokio::test(start_paused = true)]
    async fn bulk_alone_uses_the_whole_background_share() {
        // 85 per 120 s.
        let n = hour(&[Priority::Bulk]).await;
        assert!((2450..=2551).contains(&n[0]), "{n:?}");
    }

    #[tokio::test(start_paused = true)]
    async fn bulk_leaves_two_thirds_to_the_crawler_when_both_run() {
        for order in [
            [Priority::Background, Priority::Bulk],
            [Priority::Bulk, Priority::Background],
        ] {
            let n = hour(&order).await;
            let bulk_at = usize::from(order[0] == Priority::Background);
            let (bulk, crawler) = (n[bulk_at], n[1 - bulk_at]);
            assert!(bulk * 2 <= crawler + 20, "{order:?} {n:?}");
            assert!(bulk >= 500, "not starved: {order:?} {n:?}");
            assert!(bulk + crawler >= 1900, "nothing wasted: {order:?} {n:?}");
        }
    }
}
