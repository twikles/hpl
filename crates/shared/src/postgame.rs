//! Détail d'une partie terminée, demandé à l'ouverture : chronologie et rang
//! actuel des joueurs. Les joueurs y sont désignés par leur rang dans
//! `MatchSummary.participants`, jamais par un identifiant Riot.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::RankedEntry;

/// Achat (ou vente) d'un objet.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ItemEvent {
    /// Millisecondes depuis le début de la partie.
    pub at_ms: u32,
    pub item_id: u32,
    #[serde(default)]
    pub sold: bool,
}

/// Élimination : les joueurs sont des places dans `MatchSummary.participants`,
/// `x`/`y` le lieu de la mort.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct KillEvent {
    pub at_ms: u32,
    /// `None` : exécution.
    pub killer: Option<u8>,
    pub victim: u8,
    #[serde(default)]
    pub assists: Vec<u8>,
    pub x: u32,
    pub y: u32,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum ObjectiveKind {
    Dragon,
    Baron,
    Herald,
    Grubs,
    Atakhan,
}

/// Monstre épique pris : par quelle équipe, avec quels joueurs, où.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ObjectiveEvent {
    pub at_ms: u32,
    pub kind: ObjectiveKind,
    pub team_id: u16,
    #[serde(default)]
    pub players: Vec<u8>,
    pub x: u32,
    pub y: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct TimelineEvents {
    #[serde(default)]
    pub kills: Vec<KillEvent>,
    #[serde(default)]
    pub objectives: Vec<ObjectiveEvent>,
    /// Instants des balises posées par chaque joueur (Riot n'en donne pas le lieu).
    #[serde(default)]
    pub wards: Vec<Vec<u32>>,
    /// Position `[x, y]` de chaque joueur, une par minute.
    #[serde(default)]
    pub positions: Vec<Vec<[u32; 2]>>,
}

/// Chronologie compacte d'une partie (`GET /v1/match/{id}/timeline`). Chaque
/// liste suit l'ordre de `MatchSummary.participants`.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct MatchTimeline {
    /// `kills[i][j]` : fois où le joueur `i` a tué le joueur `j` (10 x 10).
    pub kills: Vec<Vec<u32>>,
    /// Morts par exécution (tourelle, sbire, monstre), hors de la matrice.
    pub executions: Vec<u32>,
    /// Achats et ventes de chaque joueur, dans l'ordre ; les annulations sont
    /// retirées.
    pub items: Vec<Vec<ItemEvent>>,
    /// Or total et expérience de chaque joueur, minute par minute. Vides pour
    /// une chronologie gardée avant leur ajout, ou d'un ancien serveur.
    #[serde(default)]
    #[ts(as = "Option<Vec<Vec<u32>>>", optional)]
    pub gold: Vec<Vec<u32>>,
    #[serde(default)]
    #[ts(as = "Option<Vec<Vec<u32>>>", optional)]
    pub xp: Vec<Vec<u32>>,
    /// CS (sbires et monstres) et dégâts aux champions cumulés, minute par
    /// minute. Vides quand la chronologie gardée ou Riot ne les donne pas.
    #[serde(default)]
    #[ts(as = "Option<Vec<Vec<u32>>>", optional)]
    pub cs: Vec<Vec<u32>>,
    #[serde(default)]
    #[ts(as = "Option<Vec<Vec<u32>>>", optional)]
    pub damage: Vec<Vec<u32>>,
    /// Événements datés ; absents d'une chronologie gardée avant leur ajout.
    #[serde(default)]
    #[ts(optional)]
    pub events: Option<TimelineEvents>,
    /// Points de compétence de chaque joueur dans l'ordre pris : 1 à 4 pour
    /// A, Z, E, R (Q, W, E, R).
    #[serde(default)]
    #[ts(as = "Option<Vec<Vec<u8>>>", optional)]
    pub skills: Vec<Vec<u8>>,
}

/// Classement actuel d'un joueur ; les deux vides = non classé.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct CurrentRank {
    pub solo: Option<RankedEntry>,
    pub flex: Option<RankedEntry>,
}

/// Rang ACTUEL des joueurs d'une partie terminée (`GET /v1/match/{id}/ranks`) :
/// Riot ne donne pas le rang du jour de la partie.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct MatchRanks {
    /// Un par participant, dans l'ordre ; `None` = non lu (bot ou `partial`).
    pub current_rank: Vec<Option<CurrentRank>>,
    /// Vrai quand un joueur n'a pas pu être lu.
    #[serde(default)]
    pub partial: bool,
}

/// Morts avant dix minutes du joueur sur une partie.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct EarlyDeath {
    pub match_id: String,
    pub deaths: u32,
}

/// `GET /v1/early-deaths/{puuid}?matches=…`.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct EarlyDeaths {
    /// Les parties connues ; une partie sans chronologie chez Riot est absente.
    pub games: Vec<EarlyDeath>,
    /// Des chronologies se lisent encore en fond : redemander plus tard.
    pub pending: bool,
}
