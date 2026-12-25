//! Contenu de l'overlay en jeu : le build connu avant la partie et, sur
//! réglage à part, l'écart d'or par voie estimé sur les objets. Rien d'autre.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::Role;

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

/// Une compétence dans l'ordre à monter, avec son icône si on la connaît.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct OverlaySkill {
    pub key: crate::Skill,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub icon: Option<String>,
}

/// Écart de valeur d'objets entre les deux joueurs d'une voie.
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

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Default, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct OverlayState {
    pub champion_name: String,
    /// Objets de départ, puis les bottes, les trois objets du cœur, le 4e et
    /// le 5e : un seul choix par case, d'après les stats du serveur.
    pub start: Vec<OverlayItem>,
    pub build: Vec<OverlayItem>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub boots: Option<OverlayItem>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<OverlayItem>>", optional)]
    pub late: Vec<OverlayItem>,
    /// Écart d'or par voie ; vide tant que son réglage est coupé.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<OverlayMatchup>>", optional)]
    pub matchups: Vec<OverlayMatchup>,
    /// Le build est coupé : seul l'écart d'or se montre.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    pub build_hidden: bool,
    /// Compétences Q, W et E dans l'ordre à monter.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<OverlaySkill>>", optional)]
    pub skill_order: Vec<OverlaySkill>,
    /// Une compétence par niveau, parcours le plus joué (11 niveaux connus).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<crate::Skill>>", optional)]
    pub skill_path: Vec<crate::Skill>,
    /// Fond opaque au lieu du fond translucide.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    pub solid: bool,
    /// Opacité du fond translucide en % (0 = celle par défaut).
    #[serde(default, skip_serializing_if = "is_zero")]
    #[ts(as = "Option<u32>", optional)]
    pub opacity: u32,
    /// Déverrouillé avec Alt+B : le panneau se déplace à la souris.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    pub unlocked: bool,
}

fn is_zero(n: &u32) -> bool {
    *n == 0
}
