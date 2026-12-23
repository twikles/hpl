//! Readers have their own connections: nobody waits for the slowest query.

use std::sync::mpsc;
use std::sync::Arc;
use std::time::Duration;

use hpl_shared::Bracket;

use super::Repo;

struct File(std::path::PathBuf);

impl File {
    fn new(name: &str) -> Self {
        File(std::env::temp_dir().join(format!("hpl-pool-{}-{name}.db", std::process::id())))
    }

    fn open(&self) -> Arc<Repo> {
        Arc::new(Repo::open(self.0.to_str().unwrap()).unwrap())
    }
}

impl Drop for File {
    fn drop(&mut self) {
        for suffix in ["", "-wal", "-shm"] {
            let mut p = self.0.clone().into_os_string();
            p.push(suffix);
            let _ = std::fs::remove_file(p);
        }
    }
}

#[test]
fn a_busy_writer_does_not_hold_back_a_read() {
    let file = File::new("writer");
    let repo = file.open();
    repo.touch_tracked("p", 1).unwrap();
    let busy = repo.lock();
    let (tx, rx) = mpsc::channel();
    let other = repo.clone();
    let read = std::thread::spawn(move || tx.send(other.match_count("26.10", Bracket::All).ok()));
    let got = rx.recv_timeout(Duration::from_secs(2));
    drop(busy);
    read.join().unwrap().unwrap();
    assert_eq!(got, Ok(Some(0)));
}

#[test]
fn a_long_read_does_not_fail_a_write_and_later_reads_see_it() {
    let file = File::new("reader");
    let repo = file.open();
    let slow = repo.read();
    let snapshot = slow.unchecked_transaction().unwrap();
    let count = |c: &rusqlite::Connection| -> i64 {
        c.query_row("SELECT COUNT(*) FROM matches", [], |r| r.get(0))
            .unwrap()
    };
    assert_eq!(count(&snapshot), 0);
    repo.mark_match_seen("EUW1_1").unwrap();
    // Its own reads stay those of the moment it began.
    assert_eq!(count(&snapshot), 0);
    drop(snapshot);
    assert_eq!(count(&slow), 1);
}

/// `forget` and `purge-all` close the base right after: what they deleted must
/// not linger in the main file behind a log left on disk.
#[test]
fn closing_the_base_folds_the_log_back_into_the_file() {
    let file = File::new("close");
    let repo = file.open();
    repo.touch_tracked("p", 1).unwrap();
    let mut log = file.0.clone().into_os_string();
    log.push("-wal");
    assert!(std::path::Path::new(&log).exists());
    drop(repo);
    assert!(!std::path::Path::new(&log).exists());
}

/// Reads go through the operating system's page cache instead of copying each
/// page: about 20 % less time on a whole champion page, a few MB of our own.
/// The pages are the file's, shared and reclaimable.
#[test]
fn readers_map_the_file_into_memory() {
    let file = File::new("mmap");
    let repo = file.open();
    let mapped: i64 = repo
        .read()
        .query_row("PRAGMA mmap_size", [], |r| r.get(0))
        .unwrap();
    assert_eq!(mapped, 1536 * 1024 * 1024);
}
