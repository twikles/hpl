//! Données gardées sur la machine : réinitialisation et export des journaux.

use std::io;
use std::path::{Path, PathBuf};

/// Préfixes des fichiers des magasins locaux (notes, amis, collection).
const STORES: [&str; 3] = ["notes.", "friends.", "collection."];

/// Argument WebView2 qui coupe l'accélération matérielle.
const NO_GPU: &str = "--disable-gpu";

/// Le réglage « accélération matérielle », lu avant la création de la fenêtre.
/// Fichier absent ou illisible : activée, comme les réglages par défaut.
pub fn hardware_acceleration(config_dir: &Path) -> bool {
    std::fs::read_to_string(config_dir.join("settings.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<hpl_shared::Settings>(&text).ok())
        .is_none_or(|s| s.hardware_acceleration)
}

/// Arguments à donner à WebView2 : ceux déjà présents, avec ou sans
/// [`NO_GPU`] selon le réglage (un redémarrage peut hériter de l'ancien).
pub fn webview_arguments(existing: &str, accelerate: bool) -> String {
    let mut args: Vec<&str> = existing
        .split_whitespace()
        .filter(|a| *a != NO_GPU)
        .collect();
    if !accelerate {
        args.push(NO_GPU);
    }
    args.join(" ")
}

/// Efface les notes, les amis suivis et la copie de la collection, sauvegardes
/// comprises. Les réglages sont remis à zéro par l'appelant.
pub fn erase(config_dir: &Path) -> io::Result<()> {
    let entries = match std::fs::read_dir(config_dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if STORES.iter().any(|store| name.starts_with(store)) && entry.file_type()?.is_file() {
            std::fs::remove_file(entry.path())?;
        }
    }
    Ok(())
}

/// Rassemble les journaux de `log_dir` en un seul fichier dans `dest_dir` et
/// renvoie son chemin. `NotFound` s'il n'y a aucun journal.
pub fn export_logs(log_dir: &Path, dest_dir: &Path, stamp: u64) -> io::Result<PathBuf> {
    let mut logs = Vec::new();
    for entry in std::fs::read_dir(log_dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with("hpl.") && name.ends_with(".log") {
            logs.push((name, entry.path()));
        }
    }
    if logs.is_empty() {
        return Err(io::Error::new(io::ErrorKind::NotFound, "aucun journal"));
    }
    logs.sort();
    let mut all = Vec::new();
    for (name, path) in logs {
        all.extend_from_slice(format!("===== {name} =====\n").as_bytes());
        all.extend(std::fs::read(path)?);
    }
    std::fs::create_dir_all(dest_dir)?;
    let path = dest_dir.join(format!("hpl-journaux-{stamp}.log"));
    std::fs::write(&path, all)?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn acceleration_is_off_only_when_the_settings_say_so() {
        let d = Dir::new();
        assert!(hardware_acceleration(&d.0), "no file yet");
        let file = |accel: bool| {
            serde_json::to_string(&hpl_shared::Settings {
                hardware_acceleration: accel,
                ..hpl_shared::Settings::default()
            })
            .unwrap()
        };
        d.file("settings.json", &file(false));
        assert!(!hardware_acceleration(&d.0));
        d.file("settings.json", &file(true));
        assert!(hardware_acceleration(&d.0));
        d.file("settings.json", "{ pas du json");
        assert!(hardware_acceleration(&d.0), "unreadable: default");
    }

    #[test]
    fn webview_arguments_add_and_remove_only_the_gpu_switch() {
        assert_eq!(webview_arguments("", false), "--disable-gpu");
        assert_eq!(webview_arguments("", true), "");
        assert_eq!(webview_arguments("--disable-gpu", true), "", "inherited");
        assert_eq!(webview_arguments("--disable-gpu", false), "--disable-gpu");
        assert_eq!(webview_arguments("--a --disable-gpu --b", true), "--a --b");
        assert_eq!(webview_arguments("--a", false), "--a --disable-gpu");
    }

    struct Dir(PathBuf);
    impl Dir {
        fn new() -> Self {
            let d = std::env::temp_dir().join(format!("hpl-local-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&d).unwrap();
            Dir(d)
        }
        fn file(&self, name: &str, content: &str) {
            std::fs::write(self.0.join(name), content).unwrap();
        }
        fn names(&self) -> Vec<String> {
            let mut n: Vec<String> = std::fs::read_dir(&self.0)
                .unwrap()
                .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
                .collect();
            n.sort();
            n
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn erase_removes_local_stores_and_their_backups_only() {
        let dir = Dir::new();
        for name in [
            "notes.json",
            "notes.corrupt-1.json",
            "friends.json",
            "friends.json.tmp",
            "collection.json",
            "settings.json",
            "autre.txt",
            "notes-perso.txt",
        ] {
            dir.file(name, "{}");
        }
        erase(&dir.0).unwrap();
        assert_eq!(
            dir.names(),
            ["autre.txt", "notes-perso.txt", "settings.json"]
        );
    }

    #[test]
    fn erase_on_a_missing_folder_is_fine() {
        let dir = Dir::new();
        erase(&dir.0.join("absent")).unwrap();
    }

    #[test]
    fn export_gathers_the_log_files_oldest_first() {
        let logs = Dir::new();
        let dest = Dir::new();
        logs.file("hpl.2026-12-22.log", "second\n");
        logs.file("hpl.2026-12-21.log", "premier\n");
        logs.file("autre.txt", "non");
        let path = export_logs(&logs.0, &dest.0.join("Téléchargements"), 42).unwrap();
        assert_eq!(path.file_name().unwrap(), "hpl-journaux-42.log");
        let text = std::fs::read_to_string(path).unwrap();
        assert_eq!(
            text,
            "===== hpl.2026-12-21.log =====\npremier\n===== hpl.2026-12-22.log =====\nsecond\n"
        );
    }

    #[test]
    fn export_without_logs_is_not_found() {
        let logs = Dir::new();
        let err = export_logs(&logs.0, &logs.0, 1).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::NotFound);
    }
}
