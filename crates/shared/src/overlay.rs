//! Contenu de l'overlay en jeu (objets à prendre et contres).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Role, Skill};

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

/// Écart de valeur d'objets entre les deux joueurs d'un même poste.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct OverlayMatchup {
    pub role: Role,
    pub ally_name: String,
    pub ally_icon: String,
    pub enemy_name: String,
    pub enemy_icon: String,
    /// Positif : l'allié a plus d'or en objets. Une estimation : le jeu ne
    /// donne pas l'or non dépensé des autres joueurs.
    pub diff: i32,
    pub mine: bool,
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
    pub matchups: Vec<OverlayMatchup>,
    pub skills: Option<OverlaySkills>,
}
