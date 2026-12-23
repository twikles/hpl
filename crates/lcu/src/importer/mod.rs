//! Importers: write runes, summoner spells and an item set through official LCU endpoints.

mod item_sets;
mod runes;
mod spells;

use crate::LcuClient;
use crate::LcuError;
use hpl_shared::{
    AramBuild, ChampionStats, FlashKey, ImportParts, ImportResult, Language, PartResult, Role,
};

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
fn failure(e: &LcuError, refused: &str, language: Language) -> String {
    let fr = language == Language::Fr;
    let say = |f: &str, en: &str| if fr { f.to_string() } else { en.to_string() };
    match e {
        LcuError::Import(m) if m.starts_with("no free rune page slot") => say(
            "aucune place libre et aucune page de runes remplaçable dans le client",
            "no free slot and no replaceable rune page in the client",
        ),
        LcuError::Import(_) => say(
            "réponse inattendue du client : rien n'a été écrasé",
            "unexpected answer from the client: nothing was overwritten",
        ),
        LcuError::Http(code) if fr => {
            format!("le client League a refusé {refused} (code {code})")
        }
        LcuError::Http(code) => format!("the League client refused {refused} (code {code})"),
        LcuError::Net(_) => say(
            "le client League n'a pas répondu",
            "the League client did not answer",
        ),
        LcuError::Json(_) => say(
            "réponse illisible du client League",
            "unreadable answer from the League client",
        ),
    }
}

/// Outcome of one part, with the player-facing reason when it failed.
fn part(
    name: &str,
    refused: &str,
    language: Language,
    r: Result<(), LcuError>,
) -> (PartResult, Option<String>) {
    match r {
        Ok(()) => (PartResult::Ok, None),
        Err(e) => {
            tracing::warn!("import {name} failed: {e}");
            (PartResult::Error, Some(failure(&e, refused, language)))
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
    let language = parts.language;
    let refused = |fr: &'static str, en: &'static str| match language {
        Language::Fr => fr,
        Language::En => en,
    };
    let skipped = (PartResult::Ok, None);
    let (runes, runes_error) = if parts.runes {
        let done = import_runes(lcu, &title, &stats.runes.value).await;
        part("runes", refused("la page", "the page"), language, done)
    } else {
        skipped.clone()
    };
    let (spells, spells_error) = if parts.spells {
        let done = import_spells(lcu, stats.spells.value, flash).await;
        part("spells", refused("les sorts", "the spells"), language, done)
    } else {
        skipped.clone()
    };
    let (items, items_error) = if parts.items {
        let done = item_sets::import_item_set_in(lcu, &title, stats, language).await;
        part("items", refused("les objets", "the items"), language, done)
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

/// ARAM: the spells and the item set. Never a rune page (there is none to
/// write): `runes` reports `Ok` as for a part that is not asked.
pub async fn import_aram(
    lcu: &LcuClient,
    build: &AramBuild,
    champion_name: &str,
    flash: FlashKey,
    parts: ImportParts,
) -> ImportResult {
    let title = format!("{champion_name} ARAM");
    let title = format!("{HPL_PREFIX}{}", title.trim_start());
    let language = parts.language;
    let refused = |fr: &'static str, en: &'static str| match language {
        Language::Fr => fr,
        Language::En => en,
    };
    let skipped = (PartResult::Ok, None);
    let (spells, spells_error) = match build.spells.filter(|_| parts.spells) {
        Some(ids) => {
            let done = import_spells(lcu, ids, flash).await;
            part("spells", refused("les sorts", "the spells"), language, done)
        }
        None => skipped.clone(),
    };
    let (items, items_error) = if parts.items && !build.items.is_empty() {
        let done = item_sets::import_aram_set(lcu, &title, build, language).await;
        part("items", refused("les objets", "the items"), language, done)
    } else {
        skipped
    };
    ImportResult {
        runes: PartResult::Ok,
        spells,
        items,
        runes_error: None,
        spells_error,
        items_error,
    }
}
