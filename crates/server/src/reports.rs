//! Signalements des applications, gardés en fichiers JSON que
//! l'administrateur lit directement sur le serveur (aucune route ne les rend).
//! Bornés en nombre, en taille totale, en âge et en débit.

use std::fs::OpenOptions;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use hpl_shared::Report;
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Copy)]
pub struct ReportLimits {
    pub files: usize,
    pub total_bytes: u64,
    pub keep_ms: u64,
    pub per_hour: usize,
}

impl Default for ReportLimits {
    fn default() -> Self {
        Self {
            files: 200,
            total_bytes: 8 * 1024 * 1024,
            keep_ms: 30 * 24 * HOUR_MS,
            per_hour: 30,
        }
    }
}

const HOUR_MS: u64 = 3_600_000;

/// Purge les signalements périmés au démarrage puis chaque heure.
pub async fn run_purge(dir: String, cancel: CancellationToken) {
    let store = ReportStore::new(&dir, ReportLimits::default());
    let mut every = tokio::time::interval(Duration::from_secs(3600));
    loop {
        tokio::select! {
            _ = cancel.cancelled() => return,
            _ = every.tick() => {}
        }
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_millis() as u64);
        if let Err(e) = store.purge(now) {
            tracing::warn!("purge des signalements : {e}");
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum ReportError {
    #[error("reports are not kept on this server")]
    Disabled,
    #[error("too many reports")]
    TooMany,
    #[error("report not written: {0}")]
    Io(#[from] io::Error),
}

pub struct ReportStore {
    dir: Option<PathBuf>,
    limits: ReportLimits,
    /// Times of the reports of the last hour; also serialises the writes.
    recent: Mutex<Vec<u64>>,
}

impl ReportStore {
    pub fn new(dir: &str, limits: ReportLimits) -> Self {
        Self {
            dir: (!dir.is_empty()).then(|| PathBuf::from(dir)),
            limits,
            recent: Mutex::default(),
        }
    }

    /// Retire les signalements périmés sans attendre qu'un autre arrive.
    pub fn purge(&self, now_ms: u64) -> io::Result<()> {
        let Some(dir) = self.dir.as_deref() else {
            return Ok(());
        };
        let _writes = self.recent.lock().unwrap_or_else(|e| e.into_inner());
        match prune(dir, self.limits, now_ms) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
            done => done,
        }
    }

    /// Écrit un signalement déjà filtré et borné, puis fait le ménage.
    pub fn save(&self, report: &Report, now_ms: u64) -> Result<(), ReportError> {
        let dir = self.dir.as_deref().ok_or(ReportError::Disabled)?;
        let mut recent = self.recent.lock().unwrap_or_else(|e| e.into_inner());
        recent.retain(|at| now_ms.saturating_sub(*at) < HOUR_MS);
        if recent.len() >= self.limits.per_hour {
            return Err(ReportError::TooMany);
        }
        let mut value = serde_json::to_value(report).map_err(io::Error::other)?;
        value["receivedMs"] = now_ms.into();
        let text = serde_json::to_string_pretty(&value).map_err(io::Error::other)?;
        create_private_dir(dir)?;
        write_new(dir, now_ms, text.as_bytes())?;
        recent.push(now_ms);
        prune(dir, self.limits, now_ms)?;
        Ok(())
    }
}

/// `report-<reçu en ms>-<n>.json` : l'ordre des noms est celui d'arrivée.
fn write_new(dir: &Path, now_ms: u64, bytes: &[u8]) -> io::Result<()> {
    let mut n = 0u32;
    loop {
        let path = dir.join(format!("report-{now_ms:013}-{n:04}.json"));
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        match options.open(path) {
            Ok(mut file) => return file.write_all(bytes),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists && n < 9_999 => n += 1,
            Err(e) => return Err(e),
        }
    }
}

fn create_private_dir(dir: &Path) -> io::Result<()> {
    let mut builder = std::fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(dir)
}

/// Retire les trop vieux, puis les plus anciens au-delà du nombre ou de la
/// taille. Les autres fichiers du dossier ne sont pas touchés.
fn prune(dir: &Path, limits: ReportLimits, now_ms: u64) -> io::Result<()> {
    let mut reports = Vec::new();
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let at = name
            .strip_prefix("report-")
            .filter(|n| n.ends_with(".json"))
            .and_then(|n| n.split('-').next())
            .and_then(|n| n.parse::<u64>().ok());
        if let Some(at) = at {
            reports.push((name, at, entry.metadata()?.len(), entry.path()));
        }
    }
    reports.sort();
    let mut count = reports.len();
    let mut total: u64 = reports.iter().map(|r| r.2).sum();
    for (_, at, size, path) in reports {
        let old = now_ms.saturating_sub(at) > limits.keep_ms;
        if old || count > limits.files || total > limits.total_bytes {
            match std::fs::remove_file(path) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
                _ => {}
            }
            count -= 1;
            total -= size;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn report(text: &str) -> Report {
        Report {
            description: text.into(),
            ..Report::default()
        }
    }

    fn names(dir: &std::path::Path) -> Vec<String> {
        let mut n: Vec<String> = std::fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        n.sort();
        n
    }

    fn store(dir: &std::path::Path, limits: ReportLimits) -> ReportStore {
        ReportStore::new(dir.to_str().unwrap(), limits)
    }

    #[test]
    fn oldest_reports_leave_past_the_count_size_and_age() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("autre.txt"), "gardé").unwrap();
        let three = ReportLimits {
            files: 3,
            per_hour: 100,
            ..ReportLimits::default()
        };
        let s = store(dir.path(), three);
        for i in 0..5 {
            s.save(&report("a"), 1_000 + i).unwrap();
        }
        let kept = names(dir.path());
        assert_eq!(kept.len(), 4, "{kept:?}");
        assert!(kept[1].starts_with("report-0000000001002-"), "{kept:?}");

        let small = ReportLimits {
            total_bytes: 700,
            ..three
        };
        store(dir.path(), small)
            .save(&report(&"b".repeat(600)), 2_000)
            .unwrap();
        assert_eq!(names(dir.path()).len(), 2);

        let week = ReportLimits {
            keep_ms: 100,
            ..three
        };
        store(dir.path(), week).save(&report("c"), 9_000).unwrap();
        assert_eq!(names(dir.path()).len(), 2, "only the new one and autre.txt");
    }

    #[test]
    fn old_reports_leave_without_waiting_for_a_new_one() {
        let dir = tempfile::tempdir().unwrap();
        let s = store(dir.path(), ReportLimits::default());
        s.save(&report("a"), 1_000).unwrap();
        let month = 30 * 24 * HOUR_MS;
        s.purge(1_000 + month).unwrap();
        assert_eq!(names(dir.path()).len(), 1);
        s.purge(1_001 + month).unwrap();
        assert!(names(dir.path()).is_empty());
        // Nothing written yet, or reports turned off: nothing to do.
        store(&dir.path().join("absent"), ReportLimits::default())
            .purge(0)
            .unwrap();
        ReportStore::new("", ReportLimits::default())
            .purge(0)
            .unwrap();
    }

    #[test]
    fn a_report_already_there_is_not_overwritten_after_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        store(dir.path(), ReportLimits::default())
            .save(&report("a"), 5)
            .unwrap();
        store(dir.path(), ReportLimits::default())
            .save(&report("b"), 5)
            .unwrap();
        assert_eq!(names(dir.path()).len(), 2);
    }

    #[test]
    fn the_hourly_rate_frees_up_again() {
        let dir = tempfile::tempdir().unwrap();
        let s = store(
            dir.path(),
            ReportLimits {
                per_hour: 2,
                ..ReportLimits::default()
            },
        );
        s.save(&report("a"), 0).unwrap();
        s.save(&report("a"), 1).unwrap();
        assert!(matches!(s.save(&report("a"), 2), Err(ReportError::TooMany)));
        s.save(&report("a"), HOUR_MS + 1).unwrap();
    }

    #[test]
    fn without_a_folder_nothing_is_kept() {
        let s = ReportStore::new("", ReportLimits::default());
        assert!(matches!(
            s.save(&report("a"), 0),
            Err(ReportError::Disabled)
        ));
    }
}
