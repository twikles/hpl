//! Contenu de l'overlay en jeu (objets à prendre et contres).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::Skill;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct OverlayItem {
    pub id: u32,
    pub name: String,
    pub icon: String,
    /// Prix total en or (0 si inconnu).
    pub gold: u32,
    /// Déjà dans l'inventaire du joueur.
    pub owned: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct OverlayCounter {
    pub item: OverlayItem,
    pub reason: String,
}

/// Ordre des compétences d'après les stats du serveur.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct OverlaySkills {
    pub max_order: [Skill; 3],
    /// La prochaine compétence à prendre ; `null` après le niveau 18.
    pub next: Option<Skill>,
    /// Un point est disponible maintenant.
    pub ready: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Default, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct OverlayState {
    pub champion_name: String,
    /// Objets de départ, puis cœur et bottes, d'après les stats du serveur.
    pub start: Vec<OverlayItem>,
    pub build: Vec<OverlayItem>,
    pub counters: Vec<OverlayCounter>,
    /// Or qui manque pour le prochain objet du build (composants possédés
    /// déduits) ; `null` sans prochain objet ou sans prix.
    pub missing_gold: Option<u32>,
    pub skills: Option<OverlaySkills>,
}
