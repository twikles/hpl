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
}

/// How often a background request re-checks while interactive ones wait.
const YIELD_POLL: Duration = Duration::from_millis(50);

struct State {
    limits: Vec<(Limit, VecDeque<Instant>)>,
    paused_until: Option<Instant>,
    /// Interactive requests currently waiting in [`RateLimiter::acquire_as`].
    interactive_waiting: usize,
}

/// Slots of a window that background requests leave free (10 %), so that a
/// player's request starts at once even while the crawler runs flat out.
fn reserve(count: u32) -> usize {
    (count / 10) as usize
}

/// Sliding-window limiter: one window per configured limit, plus a manual
/// pause. Interactive requests take priority over background ones: a
/// background request waits while any interactive one is queued, and never
/// uses the last 10 % of a window.
pub struct RateLimiter {
    state: Mutex<State>,
}

/// Counts an interactive waiter for as long as it lives (even if the waiting
/// future is dropped).
struct Waiting<'a>(&'a RateLimiter);

impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        let mut st = self.0.lock();
        st.interactive_waiting = st.interactive_waiting.saturating_sub(1);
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
            }),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        // A poisoned lock only means another task panicked; the data is still valid.
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Background acquire (the crawler).
    pub async fn acquire(&self) {
        self.acquire_as(Priority::Background).await
    }

    /// Waits until every window has room (and any pause is over), then records the request.
    pub async fn acquire_as(&self, priority: Priority) {
        let interactive = priority == Priority::Interactive;
        let _waiting = interactive.then(|| {
            self.lock().interactive_waiting += 1;
            Waiting(self)
        });
        loop {
            let wait_until = {
                let mut st = self.lock();
                let now = Instant::now();
                let mut wait: Option<Instant> = st.paused_until.filter(|p| *p > now);
                if !interactive && st.interactive_waiting > 0 {
                    wait = Some(wait.map_or(now + YIELD_POLL, |w| w.max(now + YIELD_POLL)));
                }
                for (limit, times) in st.limits.iter_mut() {
                    let window = Duration::from_secs(limit.seconds);
                    while let Some(front) = times.front() {
                        if now.duration_since(*front) >= window {
                            times.pop_front();
                        } else {
                            break;
                        }
                    }
                    let cap = if interactive {
                        limit.count as usize
                    } else {
                        limit.count as usize - reserve(limit.count)
                    };
                    if times.len() >= cap {
                        // The entry that leaves the window first frees the next slot.
                        let idx = times.len() - cap;
                        let free_at = times[idx] + window;
                        wait = Some(wait.map_or(free_at, |w| w.max(free_at)));
                    }
                }
                match wait {
                    None => {
                        for (_, times) in st.limits.iter_mut() {
                            times.push_back(now);
                        }
                        return;
                    }
                    Some(t) => t,
                }
            };
            sleep_until(wait_until).await;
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
        rl.acquire().await;
        rl.acquire().await;
        assert!(t0.elapsed() < Duration::from_millis(10));
        rl.acquire().await;
        assert!(t0.elapsed() >= Duration::from_secs(1));
    }

    #[tokio::test(start_paused = true)]
    async fn pause_for_delays_next_acquire() {
        let rl = RateLimiter::new(vec![Limit {
            count: 20,
            seconds: 1,
        }]);
        let t0 = Instant::now();
        rl.pause_for(Duration::from_secs(5));
        rl.acquire().await;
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
            rl.acquire().await;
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

    #[tokio::test(start_paused = true)]
    async fn background_leaves_a_reserve_for_interactive_requests() {
        let rl = RateLimiter::new(vec![
            Limit {
                count: 20,
                seconds: 1,
            },
            Limit {
                count: 100,
                seconds: 120,
            },
        ]);
        let t0 = Instant::now();
        for _ in 0..18 {
            rl.acquire().await;
        }
        assert!(t0.elapsed() < Duration::from_millis(10));
        // The last 2 slots of the second are kept for the player.
        rl.acquire_as(Priority::Interactive).await;
        rl.acquire_as(Priority::Interactive).await;
        assert!(t0.elapsed() < Duration::from_millis(10));
        rl.acquire().await;
        assert!(t0.elapsed() >= Duration::from_secs(1));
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
}
