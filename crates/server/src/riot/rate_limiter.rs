use std::collections::VecDeque;
use std::sync::Mutex;
use tokio::time::{sleep_until, Duration, Instant};

pub use crate::config::Limit;

struct State {
    limits: Vec<(Limit, VecDeque<Instant>)>,
    paused_until: Option<Instant>,
}

/// Sliding-window limiter: one window per configured limit, plus a manual pause.
pub struct RateLimiter {
    state: Mutex<State>,
}

impl RateLimiter {
    pub fn new(limits: Vec<Limit>) -> Self {
        let limits = limits.into_iter().map(|l| (l, VecDeque::new())).collect();
        RateLimiter {
            state: Mutex::new(State {
                limits,
                paused_until: None,
            }),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        // A poisoned lock only means another task panicked; the data is still valid.
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Waits until every window has room (and any pause is over), then records the request.
    pub async fn acquire(&self) {
        loop {
            let wait_until = {
                let mut st = self.lock();
                let now = Instant::now();
                let mut wait: Option<Instant> = st.paused_until.filter(|p| *p > now);
                for (limit, times) in st.limits.iter_mut() {
                    let window = Duration::from_secs(limit.seconds);
                    while let Some(front) = times.front() {
                        if now.duration_since(*front) >= window {
                            times.pop_front();
                        } else {
                            break;
                        }
                    }
                    if times.len() >= limit.count as usize {
                        // Oldest entry in the window frees the next slot.
                        let idx = times.len() - limit.count as usize;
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
}
