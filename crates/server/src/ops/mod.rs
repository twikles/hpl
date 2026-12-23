//! What keeps the server healthy without anyone watching: backups, and the
//! troubles reported in the logs, `/v1/status` and the app.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, SystemTime};

use hpl_shared::ServerAlert;
use tokio_util::sync::CancellationToken;

use crate::crawler::crawler::CrawlCounters;
use crate::riot::rate_limiter::RateLimiter;

pub mod backup;

/// Collection with nothing new for this long is stuck.
pub const STALLED_AFTER: i64 = 30 * 60;
/// Under this much free space the disk is nearly full.
pub const DISK_LOW_BYTES: u64 = 5 * 1024 * 1024 * 1024;
const TICK: Duration = Duration::from_secs(60);
/// A failed backup is tried again after this long.
const BACKUP_RETRY: i64 = 3600;
/// A trouble that lasts is logged again after this long.
const LOG_AGAIN: i64 = 6 * 3600;

/// One trouble and, when known, since when (epoch seconds).
pub type Alert = (ServerAlert, Option<i64>);

/// What the monitor knows of one region.
#[derive(Debug, Default, Clone)]
pub struct Figures {
    progress: u64,
    pub progressed_at: Option<i64>,
    pub disk_free: Option<u64>,
    pub last_backup_at: Option<i64>,
    /// When and why the last backup failed; cleared by a success.
    pub backup_error: Option<(i64, String)>,
}

#[derive(Debug, Default)]
pub struct RegionHealth(Mutex<Figures>);

impl RegionHealth {
    fn lock(&self) -> MutexGuard<'_, Figures> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn figures(&self) -> Figures {
        self.lock().clone()
    }

    /// `total` only grows while the collection works.
    pub fn note_progress(&self, total: u64, now: i64) {
        let mut f = self.lock();
        if f.progressed_at.is_none() || total != f.progress {
            (f.progress, f.progressed_at) = (total, Some(now));
        }
    }

    pub fn set_disk_free(&self, free: Option<u64>) {
        self.lock().disk_free = free;
    }

    pub fn backup_done(&self, at: i64) {
        let mut f = self.lock();
        (f.last_backup_at, f.backup_error) = (Some(at), None);
    }

    pub fn backup_failed(&self, at: i64, why: String) {
        self.lock().backup_error = Some((at, why));
    }

    pub fn alerts(&self, collecting: bool, key_refused: Option<i64>, now: i64) -> Vec<Alert> {
        let f = self.lock();
        let mut out = Vec::new();
        if let Some(since) = key_refused {
            out.push((ServerAlert::RiotKeyRefused, Some(since)));
        } else if let Some(at) = f
            .progressed_at
            .filter(|at| collecting && now - at >= STALLED_AFTER)
        {
            // A refused key stops the collection too: said once, above.
            out.push((ServerAlert::CollectStalled, Some(at)));
        }
        if f.disk_free.is_some_and(|free| free < DISK_LOW_BYTES) {
            out.push((ServerAlert::DiskLow, None));
        }
        if let Some((at, _)) = f.backup_error {
            out.push((ServerAlert::BackupFailed, Some(at)));
        }
        out
    }
}

/// Free bytes for this process on the disk of `path`.
#[cfg(unix)]
pub fn free_bytes(path: &Path) -> Option<u64> {
    use std::os::unix::ffi::OsStrExt;
    let path = std::ffi::CString::new(path.as_os_str().as_bytes()).ok()?;
    // SAFETY: a NUL-terminated path, and a plain struct filled by the call.
    let mut s: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(path.as_ptr(), &mut s) } != 0 {
        return None;
    }
    // The field types differ from one system to another.
    #[allow(clippy::unnecessary_cast)]
    Some((s.f_bavail as u64).saturating_mul(s.f_frsize as u64))
}

#[cfg(not(unix))]
pub fn free_bytes(_path: &Path) -> Option<u64> {
    None
}

/// One region to watch and back up.
pub struct Watch {
    pub health: Arc<RegionHealth>,
    pub limiter: Arc<RateLimiter>,
    pub counters: Arc<CrawlCounters>,
    pub collecting: bool,
    pub db: String,
    pub backup_dir: PathBuf,
    /// Backups kept, 0 = none made.
    pub backup_keep: usize,
}

impl Watch {
    fn on_disk(&self) -> bool {
        !self.db.is_empty() && self.db != ":memory:"
    }

    /// One look: progress, disk, then the backup when it is due (blocking).
    pub fn check(&self, now: SystemTime) {
        let secs = epoch(now);
        let (players, stored, skipped) = self.counters.snapshot();
        self.health.note_progress(players + stored + skipped, secs);
        if !self.on_disk() {
            return;
        }
        let parent = Path::new(&self.db)
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or(Path::new("."));
        let free = free_bytes(parent);
        self.health.set_disk_free(free);
        if self.backup_keep == 0 {
            return;
        }
        let failed_lately = self
            .health
            .figures()
            .backup_error
            .is_some_and(|(at, _)| secs - at < BACKUP_RETRY);
        if let Some(at) = backup::newest(&self.db, &self.backup_dir) {
            self.health.lock().last_backup_at = Some(epoch(at));
        }
        if failed_lately || !backup::due(&self.db, &self.backup_dir, now) {
            return;
        }
        // The backups may be on another disk than the database.
        let free = std::fs::create_dir_all(&self.backup_dir)
            .ok()
            .and_then(|()| free_bytes(&self.backup_dir))
            .or(free);
        match backup::run(&self.db, &self.backup_dir, self.backup_keep, now, free) {
            Ok(path) => {
                tracing::info!("sauvegarde faite et vérifiée : {}", path.display());
                self.health.backup_done(secs);
            }
            Err(e) => {
                tracing::error!("sauvegarde ratée : {e}");
                self.health.backup_failed(secs, e.to_string());
            }
        }
    }
}

fn epoch(t: SystemTime) -> i64 {
    t.duration_since(SystemTime::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_secs()).unwrap_or(i64::MAX))
}

pub fn now_secs() -> i64 {
    epoch(SystemTime::now())
}

fn text(alert: ServerAlert) -> &'static str {
    match alert {
        ServerAlert::RiotKeyRefused => "clé Riot refusée (expirée ?)",
        ServerAlert::CollectStalled => "collecte bloquée : rien de neuf depuis 30 minutes",
        ServerAlert::DiskLow => "disque presque plein",
        ServerAlert::BackupFailed => "la dernière sauvegarde a échoué",
        ServerAlert::Unknown => "alerte inconnue",
    }
}

/// Logs a trouble when it starts, every [`LOG_AGAIN`] while it lasts, and its end.
fn log(said: &mut HashMap<&'static str, i64>, alerts: &[Alert], now: i64) {
    said.retain(|what, _| {
        let lasts = alerts.iter().any(|(a, _)| text(*a) == *what);
        if !lasts {
            tracing::info!("terminé : {what}");
        }
        lasts
    });
    for (alert, _) in alerts {
        let what = text(*alert);
        if said.get(what).is_none_or(|at| now - at >= LOG_AGAIN) {
            tracing::error!("alerte : {what}");
            said.insert(what, now);
        }
    }
}

/// Watches until `cancel`. A copy under way does not hold the exit.
pub async fn run(watch: Watch, cancel: CancellationToken) {
    let watch = Arc::new(watch);
    let mut said = HashMap::new();
    loop {
        tokio::select! {
            _ = cancel.cancelled() => return,
            _ = tokio::time::sleep(TICK) => {}
        }
        let w = watch.clone();
        let span = tracing::Span::current();
        let check =
            tokio::task::spawn_blocking(move || span.in_scope(|| w.check(SystemTime::now())));
        tokio::select! {
            _ = cancel.cancelled() => return,
            done = check => if let Err(e) = done {
                tracing::error!("surveillance : {e}");
            }
        }
        let now = now_secs();
        let alerts = watch
            .health
            .alerts(watch.collecting, watch.limiter.key_refused_since(), now);
        log(&mut said, &alerts, now);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const GIB: u64 = 1024 * 1024 * 1024;

    fn kinds(
        h: &RegionHealth,
        collecting: bool,
        refused: Option<i64>,
        now: i64,
    ) -> Vec<ServerAlert> {
        h.alerts(collecting, refused, now)
            .into_iter()
            .map(|a| a.0)
            .collect()
    }

    #[test]
    fn a_collection_with_nothing_new_for_half_an_hour_is_stalled() {
        let h = RegionHealth::default();
        assert!(kinds(&h, true, None, 10_000).is_empty());
        h.note_progress(5, 1000);
        h.note_progress(5, 2000);
        assert!(kinds(&h, true, None, 1000 + STALLED_AFTER - 1).is_empty());
        assert_eq!(
            h.alerts(true, None, 1000 + STALLED_AFTER),
            [(ServerAlert::CollectStalled, Some(1000))]
        );
        assert!(kinds(&h, false, None, 1000 + STALLED_AFTER).is_empty());
        h.note_progress(6, 5000);
        assert!(kinds(&h, true, None, 5000).is_empty());
    }

    #[test]
    fn a_refused_key_is_said_instead_of_the_stall_it_causes() {
        let h = RegionHealth::default();
        h.note_progress(1, 0);
        assert_eq!(
            h.alerts(true, Some(7), STALLED_AFTER),
            [(ServerAlert::RiotKeyRefused, Some(7))]
        );
    }

    #[test]
    fn a_nearly_full_disk_and_a_failed_backup_are_reported_until_they_end() {
        let h = RegionHealth::default();
        h.set_disk_free(Some(GIB));
        h.backup_failed(50, "disque".into());
        assert_eq!(
            kinds(&h, false, None, 60),
            [ServerAlert::DiskLow, ServerAlert::BackupFailed]
        );
        h.set_disk_free(Some(100 * GIB));
        h.backup_done(70);
        assert!(kinds(&h, false, None, 80).is_empty());
    }

    fn watch(dir: &Path) -> Watch {
        let db = dir.join("hpl.db").to_string_lossy().into_owned();
        rusqlite::Connection::open(&db)
            .unwrap()
            .execute_batch("CREATE TABLE t(x)")
            .unwrap();
        Watch {
            health: Arc::default(),
            limiter: Arc::new(RateLimiter::new(Vec::new())),
            counters: Arc::default(),
            collecting: false,
            db,
            backup_dir: dir.join("backups"),
            backup_keep: 7,
        }
    }

    #[test]
    fn a_check_backs_up_once_a_day_and_sees_the_disk() {
        let tmp = tempfile::tempdir().unwrap();
        let w = watch(tmp.path());
        let now = SystemTime::now();
        w.check(now);
        w.check(now + Duration::from_secs(3600));
        let count = || std::fs::read_dir(&w.backup_dir).unwrap().count();
        assert_eq!(count(), 1);
        let f = w.health.figures();
        assert_eq!(f.last_backup_at, Some(epoch(now)));
        assert!(f.disk_free.is_some_and(|b| b > 0));
        w.check(now + backup::EVERY + Duration::from_secs(1));
        assert_eq!(count(), 2);
    }

    #[test]
    fn a_failed_backup_is_reported_and_retried_after_an_hour() {
        let tmp = tempfile::tempdir().unwrap();
        let w = watch(tmp.path());
        // A file where the directory should be.
        std::fs::write(&w.backup_dir, "").unwrap();
        let now = SystemTime::now();
        w.check(now);
        assert!(w.health.figures().backup_error.is_some());
        std::fs::remove_file(&w.backup_dir).unwrap();
        w.check(now + Duration::from_secs(60));
        assert!(w.health.figures().backup_error.is_some());
        w.check(now + Duration::from_secs(3600));
        assert!(w.health.figures().backup_error.is_none());
    }
}
