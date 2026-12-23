//! Bounded end of the process.

use std::future::Future;
use std::time::Duration;

use tokio::runtime::Runtime;

/// Runs `app`, then closes the runtime without waiting more than `grace` for
/// what still runs on it.
pub fn run_bounded<T>(rt: Runtime, app: impl Future<Output = T>, grace: Duration) -> T {
    let out = rt.block_on(app);
    // A thread left behind dies with the process; SQLite rolls back a write
    // cut this way, as it would after the SIGKILL this replaces.
    rt.shutdown_timeout(grace);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    /// Dropping a runtime waits for its blocking tasks: a long SQLite read
    /// kept the process alive after "arrêt terminé" until systemd killed it.
    #[test]
    fn a_running_blocking_task_does_not_hold_the_exit() {
        let rt = Runtime::new().unwrap();
        let started = Instant::now();
        let out = run_bounded(
            rt,
            async {
                let (tx, rx) = tokio::sync::oneshot::channel();
                tokio::task::spawn_blocking(move || {
                    tx.send(()).unwrap();
                    std::thread::sleep(Duration::from_secs(5));
                });
                rx.await.unwrap();
                7
            },
            Duration::from_millis(200),
        );
        assert_eq!(out, 7);
        assert!(
            started.elapsed() < Duration::from_secs(3),
            "{:?}",
            started.elapsed()
        );
    }
}
