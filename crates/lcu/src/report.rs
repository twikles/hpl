//! Ce que « Signaler un problème » et la remontée automatique envoient :
//! journaux récents et description, filtrés avant de quitter la machine.

use std::collections::HashSet;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use hpl_shared::{
    head, scrub, tail, Report, ReportKind, Settings, REPORT_DESCRIPTION_MAX, REPORT_LOGS_MAX,
};

/// Valeurs sensibles connues de cette machine, à masquer où qu'elles soient.
/// `machine` : nom d'utilisateur et de PC Windows.
pub fn secrets(settings: &Settings, machine: &[String]) -> Vec<String> {
    let typed = settings.my_riot_id.split('#').next().unwrap_or_default();
    let mut known = vec![settings.access_key.clone(), typed.trim().to_string()];
    for account in &settings.accounts {
        known.push(account.riot_id.game_name.clone());
        known.push(account.puuid.clone());
    }
    known.extend_from_slice(machine);
    known.retain(|k| !k.is_empty());
    known
}

/// Sans la première ligne, coupée en plein milieu.
fn whole_lines(cut: &str, full: &str) -> String {
    let start = full.len() - cut.len();
    if start == 0 || full.as_bytes()[start - 1] == b'\n' {
        return cut.to_string();
    }
    cut.split_once('\n')
        .map_or("", |(_, rest)| rest)
        .to_string()
}

/// Ce qu'on lit d'un fichier de journal, au plus.
const READ_MAX: u64 = 2 * REPORT_LOGS_MAX as u64;

fn read_end(path: &Path) -> std::io::Result<String> {
    let mut file = std::fs::File::open(path)?;
    let length = file.metadata()?.len();
    file.seek(SeekFrom::Start(length.saturating_sub(READ_MAX)))?;
    let mut bytes = Vec::new();
    file.take(READ_MAX).read_to_end(&mut bytes)?;
    let text = String::from_utf8_lossy(&bytes);
    Ok(match text.split_once('\n') {
        Some((_, rest)) if length > READ_MAX => rest.to_string(),
        _ => text.into_owned(),
    })
}

/// Les derniers octets des journaux de `log_dir` (lignes entières, non filtrées).
pub fn recent_logs(log_dir: &Path) -> String {
    let Ok(entries) = std::fs::read_dir(log_dir) else {
        return String::new();
    };
    let mut files: Vec<_> = entries
        .filter_map(Result::ok)
        .filter(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            name.starts_with("hpl.") && name.ends_with(".log")
        })
        .map(|e| e.path())
        .collect();
    files.sort();
    let newest = &files[files.len().saturating_sub(2)..];
    newest.iter().filter_map(|p| read_end(p).ok()).collect()
}

/// Signalement prêt à partir : filtré puis borné.
pub fn build(
    kind: ReportKind,
    version: &str,
    description: &str,
    logs: &str,
    known: &[String],
) -> Report {
    // Filtré avant d'être borné : un secret coupé en deux passerait.
    let logs = scrub(&whole_lines(tail(logs, 2 * REPORT_LOGS_MAX), logs), known);
    Report {
        kind,
        version: version.to_string(),
        description: head(&scrub(description, known), REPORT_DESCRIPTION_MAX).to_string(),
        logs: whole_lines(tail(&logs, REPORT_LOGS_MAX), &logs),
    }
}

/// Lignes de plantage gardées, et octets de chacune.
const CRASH_LINES: usize = 5;
const CRASH_LINE_MAX: usize = 500;

/// Première ligne écrite par HPL à chaque lancement.
fn start_line(line: &str) -> bool {
    line.contains(" INFO ") && line.contains(" HPL ") && line.ends_with(" démarre")
}

/// Une panique, écrite par le crochet de l'application.
fn panic_line(line: &str) -> bool {
    error_line(line).is_some_and(|(_, message)| {
        let text = match message.split_once(": ") {
            Some((target, rest)) if !target.contains(' ') => rest,
            _ => message,
        };
        text.starts_with("panique : ")
    })
}

/// Les paniques du lancement précédent (non filtrées) : entre son démarrage et
/// celui en cours. Un arrêt brutal sans panique n'en laisse aucune.
pub fn previous_crash(logs: &str) -> Option<String> {
    let lines: Vec<&str> = logs.lines().collect();
    let current = lines.iter().rposition(|l| start_line(l))?;
    let before = &lines[..current];
    let first = before
        .iter()
        .rposition(|l| start_line(l))
        .map_or(0, |i| i + 1);
    let mut panics: Vec<&str> = before[first..]
        .iter()
        .filter(|l| panic_line(l))
        .rev()
        .take(CRASH_LINES)
        .map(|l| head(l, CRASH_LINE_MAX))
        .collect();
    panics.reverse();
    (!panics.is_empty()).then(|| panics.join("\n"))
}

/// Le plantage en fin de journal : [`build`] garde la fin et filtre le tout.
pub fn with_crash(logs: &str, crash: &str) -> String {
    format!("{logs}\nPlantage au lancement précédent :\n{crash}\n")
}

/// Écart entre deux envois automatiques.
const AUTO_EVERY_S: u64 = 15 * 60;
/// Envois automatiques par 24 heures.
const AUTO_PER_DAY: usize = 5;
/// Erreurs citées dans un envoi.
const AUTO_LINES: usize = 20;

/// `(horodatage, message)` d'une ligne `ERROR` du journal.
fn error_line(line: &str) -> Option<(&str, &str)> {
    let (at, rest) = line.split_once(' ')?;
    let message = rest.trim_start().strip_prefix("ERROR ")?;
    at.starts_with(|c: char| c.is_ascii_digit())
        .then_some((at, message))
}

/// Décide quelles lignes `ERROR` nouvelles partent d'elles-mêmes, et pas trop
/// souvent.
#[derive(Default)]
pub struct ErrorWatch {
    seen: String,
    sent: HashSet<String>,
    times: Vec<u64>,
}

impl ErrorWatch {
    /// Ce qui est déjà dans les journaux au démarrage ne part pas.
    pub fn new(logs: &str) -> Self {
        let seen = logs.lines().filter_map(error_line).map(|(at, _)| at).max();
        Self {
            seen: seen.unwrap_or_default().to_string(),
            ..Self::default()
        }
    }

    /// Les nouvelles erreurs de `logs`, ou `None` (rien de neuf, ou trop tôt).
    pub fn pending(&mut self, logs: &str, now_s: u64) -> Option<String> {
        self.times.retain(|at| now_s.saturating_sub(*at) < 86_400);
        let too_soon = self
            .times
            .last()
            .is_some_and(|at| now_s.saturating_sub(*at) < AUTO_EVERY_S);
        if too_soon || self.times.len() >= AUTO_PER_DAY {
            return None;
        }
        let mut lines = Vec::new();
        for (at, message) in logs.lines().filter_map(error_line) {
            if at <= self.seen.as_str() {
                continue;
            }
            self.seen = at.to_string();
            if lines.len() < AUTO_LINES && self.sent.insert(message.to_string()) {
                lines.push(message);
            }
        }
        if lines.is_empty() {
            return None;
        }
        self.times.push(now_s);
        Some(lines.join("\n"))
    }
}
