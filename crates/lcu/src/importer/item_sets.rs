use super::HPL_PREFIX;
use crate::{LcuClient, LcuError};
use hpl_shared::{ChampionStats, Language};
use reqwest::Method;
use serde_json::{json, Map, Value};

fn item(id: u32, count: u32) -> Value {
    json!({"id": id.to_string(), "count": count})
}

fn blocks(stats: &ChampionStats, language: Language) -> Vec<Value> {
    let [start_name, core_name, boots_name] = match language {
        Language::Fr => ["Départ", "Build principal", "Bottes"],
        Language::En => ["Starting items", "Core build", "Boots"],
    };
    // Start items aggregated, first-seen order.
    let mut start: Vec<(u32, u32)> = Vec::new();
    for &id in &stats.start_items.value {
        match start.iter_mut().find(|(i, _)| *i == id) {
            Some((_, c)) => *c += 1,
            None => start.push((id, 1)),
        }
    }
    let mut out = Vec::new();
    if !start.is_empty() {
        out.push(json!({"type": start_name, "items": start.iter().map(|&(i, c)| item(i, c)).collect::<Vec<_>>()}));
    }
    if !stats.core_items.value.is_empty() {
        out.push(json!({"type": core_name, "items": stats.core_items.value.iter().map(|&i| item(i, 1)).collect::<Vec<_>>()}));
    }
    if let Some(b) = &stats.boots {
        out.push(json!({"type": boots_name, "items": [item(b.value, 1)]}));
    }
    out
}

pub async fn import_item_set(
    lcu: &LcuClient,
    title: &str,
    stats: &ChampionStats,
) -> Result<(), LcuError> {
    import_item_set_in(lcu, title, stats, Language::Fr).await
}

/// [`import_item_set`], with block names in the given language.
pub(crate) async fn import_item_set_in(
    lcu: &LcuClient,
    title: &str,
    stats: &ChampionStats,
    language: Language,
) -> Result<(), LcuError> {
    let me: Value = lcu.get("/lol-summoner/v1/current-summoner").await?;
    let summoner_id = me
        .get("summonerId")
        .and_then(Value::as_u64)
        .ok_or_else(|| LcuError::Import("current-summoner has no summonerId".into()))?;
    let path = format!("/lol-item-sets/v1/item-sets/{summoner_id}/sets");
    let doc: Value = lcu.get(&path).await?;

    // Keep every other field of the document, and every user set, verbatim.
    let mut doc: Map<String, Value> = match doc {
        Value::Object(m) => m,
        _ => {
            return Err(LcuError::Import(
                "item sets document is not an object; refusing to overwrite".into(),
            ))
        }
    };
    let mut sets: Vec<Value> = match doc.remove("itemSets") {
        Some(Value::Array(a)) => a,
        None => Vec::new(),
        Some(_) => {
            return Err(LcuError::Import(
                "itemSets is not an array; refusing to overwrite".into(),
            ))
        }
    };
    sets.retain(|s| {
        !s.get("title")
            .and_then(Value::as_str)
            .is_some_and(|t| t.starts_with(HPL_PREFIX))
    });
    sets.push(json!({
        "uid": uuid::Uuid::new_v4().to_string(),
        "title": title,
        "type": "custom",
        "map": "any",
        "mode": "any",
        "sortrank": 0,
        "startedFrom": "blank",
        "preferredItemSlots": [],
        "associatedChampions": [stats.champion_id],
        "associatedMaps": [11],
        "blocks": blocks(stats, language),
    }));
    doc.insert("itemSets".into(), Value::Array(sets));
    lcu.send(Method::PUT, &path, Some(&Value::Object(doc)))
        .await?;
    Ok(())
}
