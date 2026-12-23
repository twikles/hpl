//! Importers: write runes, summoner spells and an item set through official LCU endpoints.

mod item_sets;
mod runes;
mod spells;

use crate::LcuClient;
use crate::LcuError;
use hpl_shared::{ChampionStats, FlashKey, ImportParts, ImportResult, PartResult, Role};

pub use item_sets::import_item_set;
pub use runes::import_runes;
pub use spells::import_spells;

/// Prefix of every page / set HPL owns. HPL never touches anything else.
pub(crate) const HPL_PREFIX: &str = "HPL · ";

/// `"HPL · Ahri Mid"`.
pub fn page_title(champion_name: &str, role: Role) -> String {
    let title = format!("{champion_name} {}", role.label_fr());
    format!("{HPL_PREFIX}{}", title.trim_start())
}

/// The reason shown next to a failed import; `refused` names what was sent.
fn failure(e: &LcuError, refused: &str) -> String {
    match e {
        LcuError::Import(m) if m.starts_with("no free rune page slot") => {
            "aucune place libre : supprime une page de runes dans le client, \
             ou sélectionne une de tes pages pour que HPL la remplace"
                .into()
        }
        LcuError::Import(_) => "réponse inattendue du client : rien n'a été écrasé".into(),
        LcuError::Http(code) => format!("le client League a refusé {refused} (code {code})"),
        LcuError::Net(_) => "le client League n'a pas répondu".into(),
        LcuError::Json(_) => "réponse illisible du client League".into(),
    }
}

/// Outcome of one part, with the player-facing reason when it failed.
fn part(name: &str, refused: &str, r: Result<(), LcuError>) -> (PartResult, Option<String>) {
    match r {
        Ok(()) => (PartResult::Ok, None),
        Err(e) => {
            tracing::warn!("import {name} failed: {e}");
            (PartResult::Error, Some(failure(&e, refused)))
        }
    }
}

/// Runs the enabled imports one after the other (deterministic order); a
/// failure in one never prevents the others. A disabled part sends nothing to
/// the client and reports `Ok` (it did not fail).
pub async fn import_all(
    lcu: &LcuClient,
    stats: &ChampionStats,
    champion_name: &str,
    flash: FlashKey,
    parts: ImportParts,
) -> ImportResult {
    let title = page_title(champion_name, stats.role);
    let skipped = (PartResult::Ok, None);
    let (runes, runes_error) = if parts.runes {
        let done = import_runes(lcu, &title, &stats.runes.value).await;
        part("runes", "la page", done)
    } else {
        skipped.clone()
    };
    let (spells, spells_error) = if parts.spells {
        let done = import_spells(lcu, stats.spells.value, flash).await;
        part("spells", "les sorts", done)
    } else {
        skipped.clone()
    };
    let (items, items_error) = if parts.items {
        let done = import_item_set(lcu, &title, stats).await;
        part("items", "les objets", done)
    } else {
        skipped
    };
    ImportResult {
        runes,
        spells,
        items,
        runes_error,
        spells_error,
        items_error,
    }
}
