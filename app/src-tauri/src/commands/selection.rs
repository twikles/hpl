//! Commandes de l'écran Sélection : état, import, rôle.

use crate::{send, CommandError, Core};
use hpl_lcu::Command;
use hpl_shared::{AppState, BuildChoice, Role};
use tauri::State;

#[tauri::command]
pub fn get_state(core: State<'_, Core>) -> AppState {
    core.state.borrow().clone()
}

#[tauri::command]
pub async fn import_now(core: State<'_, Core>) -> Result<(), CommandError> {
    send(&core, Command::ImportNow).await
}

#[tauri::command]
pub async fn set_role(core: State<'_, Core>, role: Role) -> Result<(), CommandError> {
    send(&core, Command::SetRole(role)).await
}

/// Affiche une variante du build ; l'import reste à la demande.
#[tauri::command]
pub async fn choose_build(
    core: State<'_, Core>,
    runes: u32,
    core_items: u32,
) -> Result<(), CommandError> {
    send(
        &core,
        Command::ChooseBuild(BuildChoice {
            runes,
            core: core_items,
        }),
    )
    .await
}
