//! Commandes des notes personnelles sur un joueur. Les noms (get_player_note,
//! set_player_note) sont le contrat avec `app/ui/src/bridge/notes.ts`.
//! Tout reste sur le PC : voir `hpl_lcu::notes`.

use hpl_lcu::{NoteError, NoteStore};
use hpl_shared::PlayerNote;
use std::sync::Arc;
use tauri::State;

/// Disque hors du fil principal (`fsync` peut être lent).
async fn blocking(
    notes: &Arc<NoteStore>,
    work: impl FnOnce(&NoteStore) -> Result<Option<PlayerNote>, NoteError> + Send + 'static,
) -> Result<Option<PlayerNote>, String> {
    let store = Arc::clone(notes);
    tauri::async_runtime::spawn_blocking(move || work(&store))
        .await
        .map_err(|_| "io".to_string())?
        .map_err(|e| e.code().to_string())
}

#[tauri::command]
pub async fn get_player_note(
    notes: State<'_, Arc<NoteStore>>,
    puuid: String,
) -> Result<Option<PlayerNote>, String> {
    blocking(&notes, move |store| store.get(&puuid)).await
}

/// Un texte vide supprime la note.
#[tauri::command]
pub async fn set_player_note(
    notes: State<'_, Arc<NoteStore>>,
    puuid: String,
    text: String,
) -> Result<Option<PlayerNote>, String> {
    blocking(&notes, move |store| store.set(&puuid, &text)).await
}
