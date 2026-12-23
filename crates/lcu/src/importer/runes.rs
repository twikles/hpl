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

/// Writes `body` over `page` (same id): the full object the client gave is
/// kept, only the HPL fields change.
async fn put_page(lcu: &LcuClient, page: &Value, body: &Value) -> Result<u64, LcuError> {
    let mut full = page.clone();
    let (Some(id), Some(obj), Some(src)) = (id_of(page), full.as_object_mut(), body.as_object())
    else {
        return Err(LcuError::Import("rune page is not a JSON object".into()));
    };
    for (k, v) in src {
        obj.insert(k.clone(), v.clone());
    }
    lcu.send(
        Method::PUT,
        &format!("/lol-perks/v1/pages/{id}"),
        Some(&full),
    )
    .await?;
    Ok(id)
}

fn is_ours(p: &Value) -> bool {
    p.get("name")
        .and_then(Value::as_str)
        .is_some_and(|n| n.starts_with(HPL_PREFIX))
}

/// Whether the player can take one more page. The client's own answer comes
/// first; else count the pages that take a slot (temporary ones do not).
async fn has_free_slot(lcu: &LcuClient, pages: &[Value]) -> Result<bool, LcuError> {
    let inv: Value = lcu.get("/lol-perks/v1/inventory").await?;
    if let Some(can) = inv.get("canAddCustomPage").and_then(Value::as_bool) {
        return Ok(can);
    }
    let owned = inv
        .get("ownedPageCount")
        .and_then(Value::as_u64)
        .ok_or_else(|| LcuError::Import("inventory has no valid ownedPageCount".into()))?;
    let taken = pages
        .iter()
        .filter(|p| flag(p, "isEditable") && !flag(p, "isTemporary"))
        .count() as u64;
    Ok(taken < owned)
}

/// Best effort: the page is written even if it cannot be selected.
async fn select_page(lcu: &LcuClient, id: u64) {
    if let Err(e) = lcu
        .send(Method::PUT, "/lol-perks/v1/currentpage", Some(&json!(id)))
        .await
    {
        tracing::warn!("could not select the HPL rune page {id}: {e}");
    }
}

pub async fn import_runes(lcu: &LcuClient, title: &str, page: &RunePage) -> Result<(), LcuError> {
    let pages: Vec<Value> = lcu.get("/lol-perks/v1/pages").await?;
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

    // 1. Our own page is rewritten in place. Deleting it first and counting
    //    again is not reliable: the client may still list the deleted page,
    //    and the player's current page would then be overwritten.
    let ours: Vec<&Value> = pages
        .iter()
        .filter(|p| is_ours(p) && flag(p, "isEditable") && flag(p, "isDeletable"))
        .collect();
    let target = ours
        .iter()
        .find(|p| flag(p, "current"))
        .or_else(|| ours.first());
    if let Some(target) = target {
        let id = put_page(lcu, target, &body).await?;
        if !flag(target, "current") {
            select_page(lcu, id).await;
        }
        for extra in ours.iter().filter_map(|p| id_of(p)).filter(|x| *x != id) {
            if let Err(e) = delete_page(lcu, extra).await {
                tracing::warn!("could not delete old HPL rune page {extra}: {e}");
            }
        }
        return Ok(());
    }

    // 2. Create ours in a free slot.
    if has_free_slot(lcu, &pages).await? {
        lcu.send(Method::POST, "/lol-perks/v1/pages", Some(&body))
            .await?;
        return Ok(());
    }

    // 3. No free slot: one of the player's pages is replaced (the owner's
    // choice, rather than a failed import). The current one if possible, else
    // the one left untouched the longest. Replaced in place (PUT, same id):
    // a failure leaves it as it was, nothing is deleted first.
    let replaceable = || {
        pages
            .iter()
            .filter(|p| flag(p, "isEditable") && flag(p, "isDeletable") && id_of(p).is_some())
    };
    let target = replaceable()
        .find(|p| flag(p, "current"))
        .or_else(|| replaceable().find(|p| flag(p, "isActive")))
        .or_else(|| replaceable().min_by_key(|p| p.get("lastModified").and_then(Value::as_u64)));
    let Some(target) = target else {
        return Err(LcuError::Import(
            "no free rune page slot and no page can be replaced".into(),
        ));
    };
    let id = put_page(lcu, target, &body).await?;
    if !flag(target, "current") {
        select_page(lcu, id).await;
    }
    Ok(())
}
