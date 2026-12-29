//! Commandes de l'écran Sélection : état, import, rôle.

use crate::{send, CommandError, Core};
use hpl_lcu::{champion_mastery, discover_credentials, Command, LcuClient};
use hpl_shared::{AppState, BuildChoice, ChampionMastery, Role};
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

/// Adversaire de voie choisi à la main, pour cette sélection seulement.
#[tauri::command]
pub async fn set_opponent(core: State<'_, Core>, champion_id: u32) -> Result<(), CommandError> {
    send(&core, Command::SetOpponent(champion_id)).await
}

/// Affiche une variante du build ; l'import reste à la demande.
#[tauri::command]
pub async fn choose_build(
    core: State<'_, Core>,
    runes: u32,
    core_items: u32,
    page: Option<u32>,
) -> Result<(), CommandError> {
    send(
        &core,
        Command::ChooseBuild(BuildChoice {
            runes,
            core: core_items,
            page: page.unwrap_or(0),
        }),
    )
    .await
}

/// Maîtrise du joueur connecté, lue dans le client ; vide s'il est fermé.
#[tauri::command]
pub async fn get_champion_mastery() -> Vec<ChampionMastery> {
    match discover_credentials().await {
        Some(creds) => champion_mastery(&LcuClient::new(&creds)).await,
        None => Vec::new(),
    }
}
