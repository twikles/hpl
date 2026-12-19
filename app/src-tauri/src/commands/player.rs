//! Commandes du profil joueur : Riot ID, catalogue, profil, historique, LP.

use crate::Core;
use hpl_lcu::{discover_credentials, fetch_current_riot_id, resolve_my_riot_id, LcuClient};
use hpl_shared::{
    Catalog, HistoryPage, LpHistory, MyRiotId, PlayerProfile, ProfileErrorKind, RiotId,
    HISTORY_PAGE_DEFAULT, HISTORY_PAGE_MAX,
};
use tauri::State;

/// Riot ID du joueur : celui du client League s'il est ouvert, sinon le
/// réglage « Mon Riot ID ». `None` si aucun des deux n'est connu.
#[tauri::command]
pub async fn get_my_riot_id(core: State<'_, Core>) -> Result<Option<MyRiotId>, ()> {
    let from_client = match discover_credentials().await {
        Some(creds) => fetch_current_riot_id(&LcuClient::new(&creds)).await,
        None => None,
    };
    let setting = core
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .my_riot_id
        .clone();
    Ok(resolve_my_riot_id(from_client, &setting))
}

/// Noms et images de tout le jeu (vide tant que Data Dragon n'est pas chargé).
#[tauri::command]
pub fn get_catalog(core: State<'_, Core>) -> Catalog {
    core.static_data.borrow().catalog()
}

#[tauri::command]
pub async fn get_profile(
    core: State<'_, Core>,
    game_name: String,
    tag_line: String,
) -> Result<PlayerProfile, ProfileErrorKind> {
    let id =
        RiotId::parse(&format!("{game_name}#{tag_line}")).ok_or(ProfileErrorKind::InvalidRiotId)?;
    core.profiles.profile(&id).await
}

#[tauri::command]
pub async fn get_history(
    core: State<'_, Core>,
    puuid: String,
    start: u32,
    count: Option<u32>,
    queue: Option<u32>,
) -> Result<HistoryPage, ProfileErrorKind> {
    let count = count
        .unwrap_or(HISTORY_PAGE_DEFAULT)
        .clamp(1, HISTORY_PAGE_MAX);
    core.profiles.history(&puuid, start, count, queue).await
}

#[tauri::command]
pub async fn get_lp(core: State<'_, Core>, puuid: String) -> Result<LpHistory, ProfileErrorKind> {
    core.profiles.lp(&puuid).await
}
