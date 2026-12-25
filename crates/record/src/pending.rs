//! Files still being written (last recording, clips): quitting waits for them,
//! never forever.

use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::time::Duration;

#[derive(Default)]
struct Count {
    running: Mutex<usize>,
    done: Condvar,
}

#[derive(Default, Clone)]
pub struct Pending(Arc<Count>);

/// One write under way, until dropped (panic included).
pub struct Writing(Arc<Count>);

impl Pending {
    /// To call before starting the thread that writes, and to move into it.
    pub fn begin(&self) -> Writing {
        *self
            .0
            .running
            .lock()
            .unwrap_or_else(PoisonError::into_inner) += 1;
        Writing(self.0.clone())
    }

    /// Blocks until nothing is being written; `false` after `timeout`.
    pub fn wait(&self, timeout: Duration) -> bool {
        let running = self
            .0
            .running
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        let (running, _) = self
            .0
            .done
            .wait_timeout_while(running, timeout, |n| *n > 0)
            .unwrap_or_else(PoisonError::into_inner);
        *running == 0
    }
}

impl Drop for Writing {
    fn drop(&mut self) {
        *self
            .0
            .running
            .lock()
            .unwrap_or_else(PoisonError::into_inner) -= 1;
        self.0.done.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn waits_for_every_write_but_not_forever() {
        let pending = Pending::default();
        assert!(pending.wait(Duration::ZERO));
        let (a, b) = (pending.begin(), pending.begin());
        let writer = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(50));
            drop(a);
        });
        assert!(!pending.wait(Duration::from_millis(100)), "b still writes");
        writer.join().unwrap();
        let writer = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(50));
            drop(b);
        });
        assert!(pending.wait(Duration::from_secs(5)));
        writer.join().unwrap();
    }
}
