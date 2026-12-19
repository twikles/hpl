//! Réglages de l'app.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::Bracket;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum FlashKey {
    D,
    F,
}

// Debug is written by hand (below): the access key never reaches logs.
#[derive(Serialize, Deserialize, Clone, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct Settings {
    pub server_url: String,
    pub access_key: String,
    pub auto_import: bool,
    pub flash_key: FlashKey,
    pub launch_at_startup: bool,
    /// « Rang des stats » : `None` = Auto (palier solo/duo du joueur).
    /// Absent des réglages écrits avant cette option.
    #[serde(default)]
    pub stats_bracket: Option<Bracket>,
    /// « Mon Riot ID » (`Nom#TAG`), utilisé quand le client League est fermé.
    /// Vide = non renseigné. Absent des réglages écrits avant cette option.
    #[serde(default)]
    pub my_riot_id: String,
    /// Import the rune page. Absent des réglages écrits avant cette option (= oui).
    #[serde(default = "default_true")]
    pub import_runes: bool,
    /// Import the summoner spells. Absent des réglages anciens (= oui).
    #[serde(default = "default_true")]
    pub import_spells: bool,
    /// Import the item set. Absent des réglages anciens (= oui).
    #[serde(default = "default_true")]
    pub import_items: bool,
    /// Notifications « Partie trouvée » et « Import fait » quand la fenêtre
    /// est cachée. Absent des réglages anciens (= oui).
    #[serde(default = "default_true")]
    pub notifications: bool,
}

fn default_true() -> bool {
    true
}

/// Which parts of a build an import writes (see `Settings::import_parts`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ImportParts {
    pub runes: bool,
    pub spells: bool,
    pub items: bool,
}

impl ImportParts {
    pub const ALL: ImportParts = ImportParts {
        runes: true,
        spells: true,
        items: true,
    };
}

impl Settings {
    pub fn import_parts(&self) -> ImportParts {
        ImportParts {
            runes: self.import_runes,
            spells: self.import_spells,
            items: self.import_items,
        }
    }
}

impl std::fmt::Debug for Settings {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let key = if self.access_key.is_empty() {
            ""
        } else {
            "***"
        };
        f.debug_struct("Settings")
            .field("server_url", &self.server_url)
            .field("access_key", &key)
            .field("auto_import", &self.auto_import)
            .field("flash_key", &self.flash_key)
            .field("launch_at_startup", &self.launch_at_startup)
            .field("stats_bracket", &self.stats_bracket)
            .field("my_riot_id", &self.my_riot_id)
            .field("import_runes", &self.import_runes)
            .field("import_spells", &self.import_spells)
            .field("import_items", &self.import_items)
            .field("notifications", &self.notifications)
            .finish()
    }
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            server_url: "http://localhost:8787".to_string(),
            access_key: String::new(),
            auto_import: true,
            flash_key: FlashKey::F,
            launch_at_startup: true,
            stats_bracket: None,
            my_riot_id: String::new(),
            import_runes: true,
            import_spells: true,
            import_items: true,
            notifications: true,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::API_KEY_HEADER;

    #[test]
    fn settings_without_stats_bracket_still_load() {
        // A settings.json written before the « Rang des stats » option.
        let old = r#"{"serverUrl":"http://nas:8787","accessKey":"k","autoImport":false,
            "flashKey":"D","launchAtStartup":false}"#;
        let s: Settings = serde_json::from_str(old).unwrap();
        assert_eq!(s.stats_bracket, None, "Auto by default");
        assert_eq!(s.my_riot_id, "", "no Riot ID by default");
        assert_eq!(s.server_url, "http://nas:8787");
        assert!(!s.auto_import);
        let j = serde_json::to_string(&Settings {
            stats_bracket: Some(Bracket::Gold),
            ..Settings::default()
        })
        .unwrap();
        assert!(j.contains("\"statsBracket\":\"GOLD\""), "{j}");
    }

    #[test]
    fn old_settings_import_everything_and_parts_round_trip() {
        let old = r#"{"serverUrl":"http://nas:8787","accessKey":"k","autoImport":true,
            "flashKey":"F","launchAtStartup":true}"#;
        let s: Settings = serde_json::from_str(old).unwrap();
        assert_eq!(s.import_parts(), ImportParts::ALL);
        let off = Settings {
            import_items: false,
            ..s
        };
        let j = serde_json::to_string(&off).unwrap();
        assert!(j.contains("\"importItems\":false"), "{j}");
        let back: Settings = serde_json::from_str(&j).unwrap();
        assert_eq!(
            back.import_parts(),
            ImportParts {
                runes: true,
                spells: true,
                items: false
            }
        );
    }

    #[test]
    fn old_settings_keep_notifications_on() {
        let old = r#"{"serverUrl":"http://nas:8787","accessKey":"k","autoImport":true,
            "flashKey":"F","launchAtStartup":true}"#;
        let s: Settings = serde_json::from_str(old).unwrap();
        assert!(s.notifications);
        assert!(Settings::default().notifications);
    }

    #[test]
    fn settings_debug_never_shows_access_key() {
        let s = Settings {
            access_key: "tres-secret".into(),
            ..Settings::default()
        };
        let dbg = format!("{s:?}");
        assert!(!dbg.contains("tres-secret"), "{dbg}");
        assert!(dbg.contains("server_url"), "{dbg}");
    }

    #[test]
    fn settings_default() {
        let d = Settings::default();
        assert_eq!(d.server_url, "http://localhost:8787");
        assert_eq!(d.access_key, "");
        assert!(d.auto_import && d.launch_at_startup);
        assert_eq!(d.flash_key, FlashKey::F);
        assert_eq!(d.stats_bracket, None);
        assert_eq!(API_KEY_HEADER, "x-hpl-key");
    }
}
