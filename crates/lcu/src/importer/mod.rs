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
    format!("{HPL_PREFIX}{champion_name} {}", role.label_fr())
}

/// The reason shown next to a failed rune import.
fn rune_failure(e: &LcuError) -> String {
    match e {
        LcuError::Import(m) if m.starts_with("no free rune page slot") => {
            "aucune place libre : supprime une page de runes dans le client, \
             ou sélectionne une de tes pages pour que HPL la remplace"
                .into()
        }
        LcuError::Http(code) => format!("le client League a refusé la page (code {code})"),
        LcuError::Net(_) => "le client League n'a pas répondu".into(),
        other => format!("échec inattendu ({other})"),
    }
}

fn part<T, E: std::fmt::Display>(name: &str, r: Result<T, E>) -> PartResult {
    match r {
        Ok(_) => PartResult::Ok,
        Err(e) => {
            tracing::warn!("import {name} failed: {e}");
            PartResult::Error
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
    let mut runes_error = None;
    let runes = if parts.runes {
        let done = import_runes(lcu, &title, &stats.runes.value).await;
        runes_error = done.as_ref().err().map(rune_failure);
        part("runes", done)
    } else {
        PartResult::Ok
    };
    let spells = if parts.spells {
        part(
            "spells",
            import_spells(lcu, stats.spells.value, flash).await,
        )
    } else {
        PartResult::Ok
    };
    let items = if parts.items {
        part("items", import_item_set(lcu, &title, stats).await)
    } else {
        PartResult::Ok
    };
    ImportResult {
        runes,
        spells,
        items,
        runes_error,
    }
}
