//! Commandes de la liste d'amis suivis. Les noms (list_friends, add_friend,
//! remove_friend) sont le contrat avec `app/ui/src/bridge/friends.ts`.
//! Tout reste sur le PC : voir `hpl_lcu::friends`.

use crate::Core;
use hpl_lcu::{FriendError, FriendStore};
use hpl_shared::{Friend, Region, RiotId};
use std::sync::Arc;
use tauri::State;

/// Disque hors du fil principal (`fsync` peut être lent).
async fn blocking(
    friends: &Arc<FriendStore>,
    work: impl FnOnce(&FriendStore) -> Result<Vec<Friend>, FriendError> + Send + 'static,
) -> Result<Vec<Friend>, String> {
    let store = Arc::clone(friends);
    tauri::async_runtime::spawn_blocking(move || work(&store))
        .await
        .map_err(|_| "io".to_string())?
        .map_err(|e| e.code().to_string())
}

#[tauri::command]
pub async fn list_friends(friends: State<'_, Arc<FriendStore>>) -> Result<Vec<Friend>, String> {
    blocking(&friends, FriendStore::list).await
}

#[tauri::command]
pub async fn add_friend(
    friends: State<'_, Arc<FriendStore>>,
    puuid: String,
    game_name: String,
    tag_line: String,
    profile_icon_id: u32,
    region: Option<Region>,
    core: State<'_, Core>,
) -> Result<Vec<Friend>, String> {
    let riot_id = RiotId::parse(&format!("{game_name}#{tag_line}"))
        .ok_or_else(|| "invalid_player".to_string())?;
    // Sans région donnée : celle des réglages, où le profil vient d'être lu.
    let region = region.unwrap_or_else(|| {
        core.settings
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .region
    });
    blocking(&friends, move |store| {
        store.add(&puuid, riot_id, profile_icon_id, Some(region))
    })
    .await
}

#[tauri::command]
pub async fn remove_friend(
    friends: State<'_, Arc<FriendStore>>,
    puuid: String,
) -> Result<Vec<Friend>, String> {
    blocking(&friends, move |store| store.remove(&puuid)).await
}
