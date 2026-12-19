//! Commandes de la méta : accueil et tier list (serveur HPL, 0 appel Riot).

use crate::Core;
use hpl_shared::{
    HomeResponse, LadderResponse, LiveDetails, LiveGame, ProfileErrorKind, TierListResponse,
};
use tauri::State;

/// Tout l'accueil en un appel. `tier` : tranche (`GOLD`, `ALL`…), `max` :
/// palier maximum inclus ; absents = valeurs par défaut du serveur.
#[tauri::command]
pub async fn get_home(
    core: State<'_, Core>,
    tier: Option<String>,
    max: Option<String>,
) -> Result<HomeResponse, ProfileErrorKind> {
    core.meta.home(tier.as_deref(), max.as_deref()).await
}

/// Tier list filtrée ; chaque filtre est facultatif.
#[tauri::command]
pub async fn get_tierlist(
    core: State<'_, Core>,
    role: Option<String>,
    tier: Option<String>,
    max: Option<String>,
    patch: Option<String>,
) -> Result<TierListResponse, ProfileErrorKind> {
    core.meta
        .tierlist(
            role.as_deref(),
            tier.as_deref(),
            max.as_deref(),
            patch.as_deref(),
        )
        .await
}

/// Classement Challenger / Grand Maître / Maître d'une file (`solo` ou
/// `flex`) ; chaque filtre est facultatif (région : `euw1` seulement).
#[tauri::command]
pub async fn get_leaderboard(
    core: State<'_, Core>,
    queue: Option<String>,
    role: Option<String>,
    region: Option<String>,
) -> Result<LadderResponse, ProfileErrorKind> {
    core.meta
        .leaderboard(queue.as_deref(), role.as_deref(), region.as_deref())
        .await
}

/// Partie en cours d'un joueur ; `NotFound` s'il n'est pas en partie.
#[tauri::command]
pub async fn get_live_game(
    core: State<'_, Core>,
    puuid: String,
) -> Result<LiveGame, ProfileErrorKind> {
    core.meta.live_game(&puuid).await
}

/// Rang et maîtrise des dix joueurs de la partie (peut être partiel : `partial`).
#[tauri::command]
pub async fn get_live_players(
    core: State<'_, Core>,
    puuid: String,
) -> Result<LiveDetails, ProfileErrorKind> {
    core.meta.live_players(&puuid).await
}
