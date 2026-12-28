//! Sélection des champions vue par l'interface. Rien qui identifie un joueur :
//! seulement des champions, des positions et le temps restant.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::Role;

/// Ce qu'un joueur connaît du champion qu'il prend (sa maîtrise).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum Familiarity {
    FirstTime,
    Rare,
}

/// Ce que disent les parties récentes d'un joueur.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum TagKind {
    OneTrick,
    AtHome,
    OnFire,
    Tilt,
    Insomniac,
    FirstBlood,
    DiesOften,
    Farmer,
    TowerTaker,
    InTheDark,
    Marathoner,
    Sprinter,
}

/// `value` selon l'étiquette, sur `games` parties regardées.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct PlayerTag {
    pub kind: TagKind,
    pub value: f32,
    pub games: u32,
}

/// Un emplacement d'équipe.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct DraftPick {
    /// 0 tant qu'aucun champion n'est visible.
    pub champion_id: u32,
    /// Position attribuée par le client (alliés seulement).
    pub role: Option<Role>,
    /// Le joueur local.
    pub me: bool,
    /// Champion seulement survolé, pas encore choisi.
    pub hovering: bool,
    /// Moi dans toutes les files, mes alliés hors classé solo/duo (règle Riot).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub familiarity: Option<Familiarity>,
    /// Mêmes joueurs que `familiarity`, la plus parlante d'abord.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(optional, as = "Option<Vec<PlayerTag>>")]
    pub tags: Vec<PlayerTag>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct Draft {
    pub allies: Vec<DraftPick>,
    pub enemies: Vec<DraftPick>,
    /// Champions bannis des deux équipes ; absent tant qu'il n'y en a aucun.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub bans: Option<Vec<u32>>,
    /// Bans de mon équipe, dans l'ordre du client, 5 au plus ; absent tant
    /// qu'il n'y en a aucun.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub ally_bans: Option<Vec<u32>>,
    /// Bans de l'équipe adverse, mêmes règles.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub enemy_bans: Option<Vec<u32>>,
    /// `Some(true)` quand le client attend une action du joueur (bannir ou choisir).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub my_turn: Option<bool>,
    /// Numéro du skin choisi par le joueur pour son champion (celui du skin
    /// d'origine pour un chroma) ; absent avec l'apparence de base ou inconnu.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub my_skin: Option<u32>,
    /// Phase du minuteur du client (`BAN_PICK`, `FINALIZATION`, `GAME_STARTING`…).
    pub phase: String,
    /// Fin de la phase (ms depuis l'époque) ; `None` si le client ne le dit pas.
    #[ts(type = "number | null")]
    pub ends_at_ms: Option<u64>,
}

/// Maîtrise d'un champion du joueur connecté, lue dans le client League.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ChampionMastery {
    pub champion_id: u32,
    pub level: u32,
    #[ts(type = "number")]
    pub points: u64,
}

/// Build choisi à l'écran : 0 = recommandé, `n` = n-ième variante.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct BuildChoice {
    pub runes: u32,
    pub core: u32,
}
