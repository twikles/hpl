//! Persistance des réglages : `settings.json` dans le dossier de config de l'app.

use hpl_shared::Settings;
use std::path::Path;

const FILE: &str = "settings.json";

#[derive(thiserror::Error, Debug)]
pub enum SettingsError {
    #[error("écriture des réglages impossible : {0}")]
    Io(#[from] std::io::Error),
    #[error("sérialisation des réglages impossible : {0}")]
    Json(#[from] serde_json::Error),
}

/// Nettoie les réglages saisis : adresse du serveur sans espaces ni `/` final,
/// `http://` ajouté si l'adresse n'a pas de schéma.
pub fn normalize(mut settings: Settings) -> Settings {
    settings.server_url = hpl_lcu::normalize_server_url(&settings.server_url);
    settings
}

/// Lit les réglages ; `Settings::default()` si le fichier manque ou est invalide.
/// Les anciens réglages (`my_riot_id` seul) gagnent leur premier compte lié.
pub fn load(dir: &Path) -> Settings {
    let mut settings = read(dir);
    settings.migrate_accounts();
    settings.migrate_server_url();
    settings
}

fn read(dir: &Path) -> Settings {
    let path = dir.join(FILE);
    let text = match std::fs::read_to_string(&path) {
        Ok(t) => t,
        Err(e) => {
            if e.kind() != std::io::ErrorKind::NotFound {
                tracing::warn!("lecture de {} impossible : {e}", path.display());
            }
            return Settings::default();
        }
    };
    serde_json::from_str(&text).unwrap_or_else(|e| {
        tracing::warn!("{} invalide, réglages par défaut : {e}", path.display());
        Settings::default()
    })
}

/// Écrit les réglages (crée le dossier au besoin).
/// L'écriture passe par un fichier temporaire renommé, pour ne jamais laisser
/// un `settings.json` tronqué.
pub fn save(dir: &Path, settings: &Settings) -> Result<(), SettingsError> {
    std::fs::create_dir_all(dir)?;
    let json = serde_json::to_string_pretty(settings)?;
    let tmp = dir.join(format!("{FILE}.tmp"));
    std::fs::write(&tmp, json)?;
    std::fs::rename(&tmp, dir.join(FILE))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use hpl_shared::{Bracket, FlashKey};

    #[test]
    fn round_trip() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("nested");
        let mut s = Settings {
            server_url: "http://192.168.1.10:8787".into(),
            access_key: "cle-de-test".into(),
            auto_import: false,
            flash_key: FlashKey::D,
            launch_at_startup: false,
            stats_bracket: Some(Bracket::Gold),
            my_riot_id: "Moi#EUW".into(),
            import_items: false,
            ..Settings::default()
        };
        s.migrate_accounts();
        save(&dir, &s).unwrap();
        assert_eq!(load(&dir), s);
    }

    #[test]
    fn load_migrates_a_lone_riot_id_to_a_linked_account() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(
            tmp.path().join(FILE),
            r#"{"serverUrl":"http://nas:8787","accessKey":"k","autoImport":true,
               "flashKey":"F","launchAtStartup":true,"myRiotId":"Moi#EUW"}"#,
        )
        .unwrap();
        let s = load(tmp.path());
        assert_eq!(s.accounts.len(), 1);
        assert_eq!(s.active_account, Some(s.accounts[0].riot_id.clone()));
    }

    #[test]
    fn file_written_before_stats_bracket_keeps_its_values_and_is_auto() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(
            tmp.path().join(FILE),
            r#"{"serverUrl":"http://nas:8787","accessKey":"k","autoImport":false,
               "flashKey":"D","launchAtStartup":false}"#,
        )
        .unwrap();
        let s = load(tmp.path());
        assert_eq!(s.server_url, "http://nas:8787");
        assert_eq!(s.flash_key, FlashKey::D);
        assert!(!s.auto_import);
        assert_eq!(s.stats_bracket, None, "Auto");
    }

    #[test]
    fn normalize_adds_scheme_and_trims() {
        let s = normalize(Settings {
            server_url: " 192.168.1.20:8787/ ".into(),
            ..Settings::default()
        });
        assert_eq!(s.server_url, "http://192.168.1.20:8787");
        let s = normalize(Settings {
            server_url: "https://hpl.example/".into(),
            ..Settings::default()
        });
        assert_eq!(s.server_url, "https://hpl.example");
    }

    #[test]
    fn missing_file_gives_default() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(load(tmp.path()), Settings::default());
    }

    #[test]
    fn invalid_file_gives_default() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join(FILE), "{ pas du json").unwrap();
        assert_eq!(load(tmp.path()), Settings::default());
    }
}
