use crate::{LcuClient, LcuError};
use hpl_shared::FlashKey;
use reqwest::Method;
use serde_json::json;

const FLASH: u32 = 4;

/// Flash goes on the chosen key; without Flash the given order is kept.
pub async fn import_spells(
    lcu: &LcuClient,
    spells: [u32; 2],
    flash: FlashKey,
) -> Result<(), LcuError> {
    let [a, b] = spells;
    let (s1, s2) = if a == FLASH || b == FLASH {
        let other = if a == FLASH { b } else { a };
        match flash {
            FlashKey::D => (FLASH, other),
            FlashKey::F => (other, FLASH),
        }
    } else {
        (a, b)
    };
    lcu.send(
        Method::PATCH,
        "/lol-champ-select/v1/session/my-selection",
        Some(&json!({"spell1Id": s1, "spell2Id": s2})),
    )
    .await?;
    Ok(())
}
