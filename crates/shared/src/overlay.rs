//! Contenu de l'overlay en jeu : le build connu avant la partie, rien de plus
//! (règles Riot : ni conclusion tirée de la partie, ni décision dictée).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct OverlayItem {
    pub id: u32,
    pub name: String,
    pub icon: String,
    /// Prix total en or (0 si inconnu).
    pub gold: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Default, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct OverlayState {
    pub champion_name: String,
    /// Objets de départ, puis cœur et bottes, d'après les stats du serveur.
    pub start: Vec<OverlayItem>,
    pub build: Vec<OverlayItem>,
}
