use super::HPL_PREFIX;
use crate::{LcuClient, LcuError};
use hpl_shared::RunePage;
use reqwest::Method;
use serde_json::{json, Value};

fn flag(p: &Value, key: &str) -> bool {
    p.get(key).and_then(Value::as_bool).unwrap_or(false)
}

fn id_of(p: &Value) -> Option<u64> {
    p.get("id").and_then(Value::as_u64)
}

async fn delete_page(lcu: &LcuClient, id: u64) -> Result<(), LcuError> {
    lcu.send(Method::DELETE, &format!("/lol-perks/v1/pages/{id}"), None)
        .await?;
    Ok(())
}

pub async fn import_runes(lcu: &LcuClient, title: &str, page: &RunePage) -> Result<(), LcuError> {
    // 1. Remove our previous pages (and only those).
    let pages: Vec<Value> = lcu.get("/lol-perks/v1/pages").await?;
    for p in &pages {
        let ours = p
            .get("name")
            .and_then(Value::as_str)
            .is_some_and(|n| n.starts_with(HPL_PREFIX));
        if let (true, true, Some(id)) = (ours, flag(p, "isDeletable"), id_of(p)) {
            // Best effort: a failed cleanup must not cancel the import.
            if let Err(e) = delete_page(lcu, id).await {
                tracing::warn!("could not delete old HPL rune page {id}: {e}");
            }
        }
    }

    // 2. Free slot? Recount after the deletes.
    let pages: Vec<Value> = lcu.get("/lol-perks/v1/pages").await?;
    let inv: Value = lcu.get("/lol-perks/v1/inventory").await?;
    let owned = inv
        .get("ownedPageCount")
        .and_then(Value::as_u64)
        .ok_or_else(|| LcuError::Import("inventory has no valid ownedPageCount".into()))?;
    let editable = pages.iter().filter(|p| flag(p, "isEditable")).count() as u64;

    let perks: Vec<u32> = page
        .perk_ids
        .iter()
        .chain(page.shard_ids.iter())
        .copied()
        .collect();
    let body = json!({
        "name": title,
        "primaryStyleId": page.primary_style_id,
        "subStyleId": page.sub_style_id,
        "selectedPerkIds": perks,
        "current": true,
    });

    if editable >= owned {
        // No free slot. The only page we may ever overwrite: the current,
        // editable one. It is replaced in place (PUT, same id), so a failure
        // leaves the user's page as it was — it is never deleted first.
        let editable_pages = || pages.iter().filter(|p| flag(p, "isEditable"));
        let current = editable_pages()
            .find(|p| flag(p, "current"))
            .or_else(|| editable_pages().find(|p| flag(p, "isActive")));
        let current = current.filter(|p| flag(p, "isDeletable"));
        let Some((id, mut full)) = current.and_then(|p| Some((id_of(p)?, p.clone()))) else {
            return Err(LcuError::Import(
                "no free rune page slot and the current page is not editable and deletable".into(),
            ));
        };
        // Start from the full page object the client gave us; overwrite only
        // the HPL fields and keep `id` and every other field verbatim.
        let Some(obj) = full.as_object_mut() else {
            return Err(LcuError::Import("rune page is not a JSON object".into()));
        };
        if let Some(src) = body.as_object() {
            for (k, v) in src {
                obj.insert(k.clone(), v.clone());
            }
        }
        let body = full;
        lcu.send(
            Method::PUT,
            &format!("/lol-perks/v1/pages/{id}"),
            Some(&body),
        )
        .await?;
        return Ok(());
    }

    // 3. Create ours in the free slot.
    lcu.send(Method::POST, "/lol-perks/v1/pages", Some(&body))
        .await?;
    Ok(())
}
