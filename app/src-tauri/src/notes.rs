//! Commandes des notes personnelles sur un joueur. Les noms (get_player_note,
//! set_player_note) sont le contrat avec `app/ui/src/bridge/notes.ts`.
//! Tout reste sur le PC : voir `hpl_lcu::notes`.

use hpl_lcu::NoteStore;
use hpl_shared::PlayerNote;
use tauri::State;

#[tauri::command]
pub fn get_player_note(
    notes: State<'_, NoteStore>,
    puuid: String,
) -> Result<Option<PlayerNote>, String> {
    notes.get(&puuid).map_err(|e| e.code().to_string())
}

/// Un texte vide supprime la note.
#[tauri::command]
pub fn set_player_note(
    notes: State<'_, NoteStore>,
    puuid: String,
    text: String,
) -> Result<Option<PlayerNote>, String> {
    notes.set(&puuid, &text).map_err(|e| e.code().to_string())
}
