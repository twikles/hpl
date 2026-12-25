//! Conditions d'utilisation et confidentialité, ouvertes dans le navigateur.
//! L'adresse est [`hpl_shared::LEGAL_SITE`].

use hpl_shared::{legal_url, LEGAL_SITE};
use serde::Deserialize;

/// Seules ces deux pages s'ouvrent : l'interface ne donne jamais d'adresse.
#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum LegalPage {
    Terms,
    Privacy,
}

/// Faux tant qu'aucune adresse n'est fixée.
#[tauri::command]
pub fn has_legal_pages() -> bool {
    !LEGAL_SITE.is_empty()
}

#[tauri::command]
pub fn open_legal(page: LegalPage) -> Result<(), String> {
    let path = match page {
        LegalPage::Terms => "terms",
        LegalPage::Privacy => "privacy",
    };
    let url = legal_url(path).ok_or_else(|| "no_address".to_string())?;
    std::process::Command::new("explorer")
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}
