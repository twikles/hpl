//! Récap de fin de partie, lu dans le client League (voir
//! `hpl-lcu/src/end_of_game.rs`).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Chiffres du joueur pour la partie qui vient de finir. Un chiffre absent de la
/// réponse du client reste `null` : jamais remplacé par zéro.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct Recap {
    #[ts(type = "number")]
    pub game_id: u64,
    /// File de la partie, telle que suivie par le gameflow (le bloc de fin de
    /// partie ne la donne qu'en texte).
    pub queue_id: Option<u32>,
    /// `null` : résultat inconnu ou partie annulée.
    pub win: Option<bool>,
    /// Reddition anticipée : ni victoire ni défaite.
    pub remake: bool,
    /// Partie personnalisée ou d'entraînement : pas de note.
    pub custom: bool,
    pub duration_s: Option<u32>,
    pub champion_id: Option<u32>,
    /// Riot ID du joueur tel que donné par le client (vide si absent).
    pub game_name: String,
    pub tag_line: String,
    pub kills: Option<u32>,
    pub deaths: Option<u32>,
    pub assists: Option<u32>,
    /// Sbires et monstres neutres.
    pub cs: Option<u32>,
    pub gold: Option<u32>,
    /// Dégâts infligés aux champions.
    pub damage: Option<u32>,
    pub vision_score: Option<u32>,
    pub level: Option<u32>,
    pub items: Vec<u32>,
    /// LP de la partie (classée seulement) ; `null` tant qu'ils sont inconnus.
    pub lp: Option<LpChange>,
}

/// Rang dans la file de la partie, à un instant donné.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct LpRank {
    /// `GOLD`, `MASTER`…
    pub tier: String,
    /// `IV` à `I` ; sans objet au sommet.
    pub division: String,
    pub lp: u32,
}

/// Rang avant et après la partie.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct LpChange {
    pub before: LpRank,
    pub after: LpRank,
    /// LP gagnés (négatif : perdus), promotions et rétrogradations comprises.
    pub delta: i32,
}
