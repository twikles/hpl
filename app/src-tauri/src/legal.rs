//! Conditions d'utilisation et confidentialité, ouvertes dans le navigateur.

use serde::Deserialize;

/// À remplacer par l'adresse du site publié (`/terms`, `/privacy`).
const LEGAL_SITE: &str = "https://hpl.example";

/// Seules ces deux pages s'ouvrent : l'interface ne donne jamais d'adresse.
#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum LegalPage {
    Terms,
    Privacy,
}

#[tauri::command]
pub fn open_legal(page: LegalPage) -> Result<(), String> {
    let path = match page {
        LegalPage::Terms => "terms",
        LegalPage::Privacy => "privacy",
    };
    std::process::Command::new("explorer")
        .arg(format!("{LEGAL_SITE}/{path}"))
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}
