//! Commandes de la méta : accueil et tier list (serveur HPL, 0 appel Riot).

use crate::Core;
use hpl_shared::{HomeResponse, ProfileErrorKind, TierListResponse};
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
