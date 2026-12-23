//! Contenu de l'overlay en jeu : le build connu avant la partie et, chacun sur
//! son réglage à part, l'écart d'or par voie estimé sur les objets et le temps
//! restant des effets du Nashor et du dragon ancestral. Rien d'autre.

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

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum ObjectiveKind {
    Baron,
    Elder,
}

/// Un joueur de l'équipe qui a pris l'objectif.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct OverlayHolder {
    pub name: String,
    pub icon: String,
    /// `false` : mort à la prise, ou mort depuis.
    pub has: bool,
}

/// Effet d'un objectif épique encore actif.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct OverlayObjective {
    pub kind: ObjectiveKind,
    /// Pris par l'équipe du joueur.
    pub ally: bool,
    pub remaining_s: u32,
    pub players: Vec<OverlayHolder>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Default, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct OverlayState {
    pub champion_name: String,
    /// Objets de départ, puis cœur et bottes, d'après les stats du serveur.
    pub start: Vec<OverlayItem>,
    pub build: Vec<OverlayItem>,
    /// Écart d'or par voie ; vide tant que son réglage est coupé.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<OverlayMatchup>>", optional)]
    pub matchups: Vec<OverlayMatchup>,
    /// Le build est coupé : seul l'écart d'or se montre.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[ts(as = "Option<bool>", optional)]
    pub build_hidden: bool,
    /// Effets en cours ; vide tant que leur réglage est coupé.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<OverlayObjective>>", optional)]
    pub objectives: Vec<OverlayObjective>,
    /// Panneau détaillé (réglage à part) : runes, sorts et ordre des sorts du
    /// build, connus avant la partie. Vides quand le réglage est coupé.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<OverlayItem>>", optional)]
    pub runes: Vec<OverlayItem>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<OverlayItem>>", optional)]
    pub spells: Vec<OverlayItem>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<crate::Skill>>", optional)]
    pub skill_order: Vec<crate::Skill>,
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
