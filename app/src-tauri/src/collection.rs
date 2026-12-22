//! Commande de l'écran Collection. Le nom (get_collection) est le contrat avec
//! `app/ui/src/bridge/collection.ts`. Lecture seule du client League ; la copie
//! reste sur le PC : voir `hpl_lcu::collection`.

use hpl_lcu::{collection_view, discover_credentials, CollectionStore, LcuClient};
use hpl_shared::CollectionView;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::State;

#[tauri::command]
pub async fn get_collection(store: State<'_, Arc<CollectionStore>>) -> Result<CollectionView, ()> {
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64);
    let client = discover_credentials()
        .await
        .map(|creds| LcuClient::new(&creds));
    Ok(collection_view(client, store.inner().clone(), now_ms).await)
}
