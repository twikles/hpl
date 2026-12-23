//! Online, verified, bounded backups of one SQLite database, kept in a
//! directory only the server's user can read.

use std::fs::File;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use rusqlite::backup::{Backup, StepResult};
use rusqlite::{Connection, OpenFlags};

/// A new backup once the newest one is this old.
pub const EVERY: Duration = Duration::from_secs(24 * 3600);
/// Free space that must remain once a backup is written.
pub const RESERVE_BYTES: u64 = 2 * 1024 * 1024 * 1024;

#[derive(Debug, thiserror::Error)]
pub enum BackupError {
    #[error("disque trop plein : {free} octets libres, {needed} nécessaires")]
    DiskFull { free: u64, needed: u64 },
    #[error("copie invalide : {0}")]
    Corrupt(String),
    #[error("base occupée, copie abandonnée")]
    Busy,
    #[error("sqlite: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("fichier : {0}")]
    Io(#[from] std::io::Error),
}

/// `YYYYMMDD-HHMMSS`, UTC: names sort by date.
fn stamp(at: SystemTime) -> String {
    let ms = at
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX));
    crate::time::rfc3339_from_millis(ms)
        .replace(['-', ':', 'Z'], "")
        .replace('T', "-")
}

fn stem(db: &str) -> String {
    Path::new(db)
        .file_stem()
        .map_or_else(|| "base".into(), |s| s.to_string_lossy().into_owned())
}

/// The backups of `db` in `dir`, oldest first, with those cut short (`.tmp`).
fn files(db: &str, dir: &Path) -> std::io::Result<(Vec<PathBuf>, Vec<PathBuf>)> {
    let prefix = format!("{}-", stem(db));
    // Exactly the date: `hpl-kr-…` is not a backup of `hpl`.
    let ours = |name: &str| {
        name.strip_prefix(&prefix)
            .and_then(|r| r.strip_suffix(".db"))
            .is_some_and(|d| {
                d.len() == 15
                    && d.bytes().enumerate().all(|(i, b)| {
                        if i == 8 {
                            b == b'-'
                        } else {
                            b.is_ascii_digit()
                        }
                    })
            })
    };
    let (mut done, mut cut) = (Vec::new(), Vec::new());
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok((done, cut)),
        Err(e) => return Err(e),
    };
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if ours(&name) {
            done.push(entry.path());
        } else if name.strip_suffix(".tmp").is_some_and(ours) {
            cut.push(entry.path());
        }
    }
    done.sort();
    Ok((done, cut))
}

/// When the newest backup of `db` was made.
pub fn newest(db: &str, dir: &Path) -> Option<SystemTime> {
    let (done, _) = files(db, dir).ok()?;
    std::fs::metadata(done.last()?).ok()?.modified().ok()
}

pub fn due(db: &str, dir: &Path, now: SystemTime) -> bool {
    newest(db, dir).is_none_or(|at| now.duration_since(at).is_ok_and(|age| age >= EVERY))
}

fn create_private_dir(dir: &Path) -> std::io::Result<()> {
    if dir.is_dir() {
        return Ok(());
    }
    let mut builder = std::fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(dir)
}

fn create_private_file(path: &Path) -> std::io::Result<File> {
    let mut options = File::options();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(path)
}

/// Copies `db` into `into` with SQLite's online backup, then checks the copy.
/// All pages in one step: with a write-ahead log the writer goes on meanwhile,
/// and a copy made in several steps would start over at each of its writes.
fn copy(db: &str, into: &Path) -> Result<(), BackupError> {
    let flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let source = Connection::open_with_flags(db, flags)?;
    source.busy_timeout(Duration::from_secs(30))?;
    let mut target = Connection::open_with_flags(into, flags)?;
    {
        let backup = Backup::new(&source, &mut target)?;
        // Busy and locked have already waited the busy timeout above.
        if backup.step(-1)? != StepResult::Done {
            return Err(BackupError::Busy);
        }
    }
    // One file, without -wal beside it.
    target.query_row("PRAGMA journal_mode = DELETE", [], |_| Ok(()))?;
    let checked: String = target.query_row("PRAGMA quick_check", [], |r| r.get(0))?;
    if checked != "ok" {
        return Err(BackupError::Corrupt(checked));
    }
    target.close().map_err(|(_, e)| e)?;
    Ok(())
}

/// Backs `db` up into `dir`, then keeps only the newest `keep` backups.
/// `free` is the space left on that disk, `None` when unknown.
pub fn run(
    db: &str,
    dir: &Path,
    keep: usize,
    now: SystemTime,
    free: Option<u64>,
) -> Result<PathBuf, BackupError> {
    create_private_dir(dir)?;
    for cut in files(db, dir)?.1 {
        std::fs::remove_file(cut)?;
    }
    let size = |p: &str| std::fs::metadata(p).map_or(0, |m| m.len());
    let needed = size(db) + size(&format!("{db}-wal")) + RESERVE_BYTES;
    if let Some(free) = free.filter(|f| *f < needed) {
        return Err(BackupError::DiskFull { free, needed });
    }
    let done = dir.join(format!("{}-{}.db", stem(db), stamp(now)));
    let part = done.with_extension("db.tmp");
    let file = create_private_file(&part)?;
    let written = copy(db, &part).and_then(|()| {
        file.set_modified(now)?;
        file.sync_all()?;
        std::fs::rename(&part, &done)?;
        Ok(())
    });
    if let Err(e) = written {
        let _ = std::fs::remove_file(&part);
        return Err(e);
    }
    // The new name must outlive a power cut before older copies go.
    #[cfg(unix)]
    File::open(dir)?.sync_all()?;
    let (all, _) = files(db, dir)?;
    for old in &all[..all.len().saturating_sub(keep.max(1))] {
        std::fs::remove_file(old)?;
    }
    Ok(done)
}

/// Removes every backup of `db` (an erasure must reach the copies too).
pub fn delete_all(db: &str, dir: &Path) -> std::io::Result<usize> {
    let (done, cut) = files(db, dir)?;
    for path in done.iter().chain(&cut) {
        std::fs::remove_file(path)?;
    }
    Ok(done.len() + cut.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY: u64 = 24 * 3600;

    fn at(secs: u64) -> SystemTime {
        SystemTime::UNIX_EPOCH + Duration::from_secs(secs)
    }

    /// A WAL database with one row per insert, its writer still open.
    fn database(dir: &Path, name: &str) -> (String, Connection) {
        let path = dir.join(name).to_string_lossy().into_owned();
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(
            "PRAGMA journal_mode = WAL; CREATE TABLE t(x); INSERT INTO t VALUES (1), (2), (3);",
        )
        .unwrap();
        (path, conn)
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut v: Vec<String> = std::fs::read_dir(dir)
            .map(|d| {
                d.map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default();
        v.sort();
        v
    }

    #[test]
    fn a_backup_is_one_verified_file_with_the_rows_of_the_wal() {
        let tmp = tempfile::tempdir().unwrap();
        let (db, _writer) = database(tmp.path(), "hpl.db");
        let dir = tmp.path().join("backups");
        // 2026-12-23T16:00:00Z
        let out = run(&db, &dir, 3, at(1_798_041_600), Some(u64::MAX)).unwrap();
        assert_eq!(out, dir.join("hpl-20261223-160000.db"));
        assert_eq!(names(&dir), ["hpl-20261223-160000.db"]);
        let copy = Connection::open(&out).unwrap();
        let n: u32 = copy
            .query_row("SELECT COUNT(*) FROM t", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 3);
    }

    #[cfg(unix)]
    #[test]
    fn the_directory_and_the_files_are_private() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let (db, _writer) = database(tmp.path(), "hpl.db");
        let dir = tmp.path().join("backups");
        let out = run(&db, &dir, 3, at(DAY), Some(u64::MAX)).unwrap();
        let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!((mode(&dir), mode(&out)), (0o700, 0o600));
    }

    #[test]
    fn rotation_keeps_the_newest_of_this_database_only() {
        let tmp = tempfile::tempdir().unwrap();
        let (db, _a) = database(tmp.path(), "hpl.db");
        let (kr, _b) = database(tmp.path(), "hpl-kr.db");
        let dir = tmp.path().join("backups");
        run(&kr, &dir, 2, at(DAY), Some(u64::MAX)).unwrap();
        std::fs::write(dir.join("hpl-notes.db"), "à moi").unwrap();
        for day in 1..=4 {
            run(&db, &dir, 2, at(day * DAY), Some(u64::MAX)).unwrap();
        }
        assert_eq!(
            names(&dir),
            [
                "hpl-19700104-000000.db",
                "hpl-19700105-000000.db",
                "hpl-kr-19700102-000000.db",
                "hpl-notes.db",
            ]
        );
    }

    #[test]
    fn nothing_is_written_when_the_disk_is_too_full() {
        let tmp = tempfile::tempdir().unwrap();
        let (db, _writer) = database(tmp.path(), "hpl.db");
        let dir = tmp.path().join("backups");
        let e = run(&db, &dir, 3, at(DAY), Some(RESERVE_BYTES)).unwrap_err();
        assert!(matches!(e, BackupError::DiskFull { .. }), "{e}");
        assert!(names(&dir).is_empty());
    }

    #[test]
    fn a_source_that_is_not_a_database_leaves_no_file_and_keeps_the_old_ones() {
        let tmp = tempfile::tempdir().unwrap();
        let (db, writer) = database(tmp.path(), "hpl.db");
        let dir = tmp.path().join("backups");
        run(&db, &dir, 1, at(DAY), Some(u64::MAX)).unwrap();
        drop(writer);
        std::fs::write(&db, vec![7u8; 8192]).unwrap();
        assert!(run(&db, &dir, 1, at(2 * DAY), Some(u64::MAX)).is_err());
        assert_eq!(names(&dir), ["hpl-19700102-000000.db"]);
    }

    #[test]
    fn a_copy_cut_short_earlier_is_removed() {
        let tmp = tempfile::tempdir().unwrap();
        let (db, _writer) = database(tmp.path(), "hpl.db");
        let dir = tmp.path().join("backups");
        std::fs::create_dir(&dir).unwrap();
        std::fs::write(dir.join("hpl-19700101-000000.db.tmp"), "moitié").unwrap();
        run(&db, &dir, 3, at(DAY), Some(u64::MAX)).unwrap();
        assert_eq!(names(&dir), ["hpl-19700102-000000.db"]);
    }

    #[test]
    fn a_backup_is_due_when_the_newest_is_a_day_old() {
        let tmp = tempfile::tempdir().unwrap();
        let (db, _writer) = database(tmp.path(), "hpl.db");
        let dir = tmp.path().join("backups");
        assert_eq!(newest(&db, &dir), None);
        run(&db, &dir, 3, at(10 * DAY), Some(u64::MAX)).unwrap();
        assert_eq!(newest(&db, &dir), Some(at(10 * DAY)));
        assert!(!due(&db, &dir, at(10 * DAY + DAY - 1)));
        assert!(due(&db, &dir, at(11 * DAY)));
    }

    #[test]
    fn erasing_removes_every_copy_of_that_database() {
        let tmp = tempfile::tempdir().unwrap();
        let (db, _a) = database(tmp.path(), "hpl.db");
        let (kr, _b) = database(tmp.path(), "hpl-kr.db");
        let dir = tmp.path().join("backups");
        run(&db, &dir, 3, at(DAY), Some(u64::MAX)).unwrap();
        run(&db, &dir, 3, at(2 * DAY), Some(u64::MAX)).unwrap();
        run(&kr, &dir, 3, at(DAY), Some(u64::MAX)).unwrap();
        std::fs::write(dir.join("hpl-19700104-000000.db.tmp"), "moitié").unwrap();
        assert_eq!(delete_all(&db, &dir).unwrap(), 3);
        assert_eq!(names(&dir), ["hpl-kr-19700102-000000.db"]);
        assert_eq!(delete_all(&db, &tmp.path().join("absent")).unwrap(), 0);
    }
}
