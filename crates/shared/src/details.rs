//! Pages champion détaillées et duos, calculés par le serveur HPL sur les parties collectées.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Bracket, Rated, Role, Skill, Tier};

/// Parties d'une durée donnée (tranches de 5 minutes).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct DurationPoint {
    /// Borne basse de la tranche, en minutes (15 = moins de 20 min, 40 = 40 min et plus).
    pub from_min: u32,
    pub games: u32,
    pub win_rate: f64,
}

/// Un jour (UTC) du champion dans ce rôle.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct DayPoint {
    /// Début du jour, millisecondes depuis l'époque Unix.
    #[ts(type = "number")]
    pub day: u64,
    pub patch: String,
    pub games: u32,
    pub win_rate: f64,
    pub pick_rate: f64,
    pub ban_rate: f64,
}

/// Moyennes du champion que [`crate::RankAverages`] ne donne pas, lues dans les
/// parties collectées. `null` : aucune partie ne porte le chiffre.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ChampionFigures {
    /// CS, or et expérience à 15 minutes.
    pub cs15: Option<f64>,
    pub gold15: Option<f64>,
    pub xp15: Option<f64>,
    /// (Éliminations + assistances) / éliminations de l'équipe.
    pub kill_participation: Option<f64>,
    /// Dégâts aux champions / ceux de l'équipe.
    pub damage_share: Option<f64>,
}

/// `GET /v1/champion/{id}/details` : tableaux du build, du plus joué au moins joué.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ChampionDetails {
    pub champion_id: u32,
    pub role: Option<Role>,
    pub patch: String,
    #[serde(default)]
    pub from_previous_patch: bool,
    pub bracket: Bracket,
    #[serde(default)]
    pub bracket_max: Option<Tier>,
    pub games: u32,
    /// Runes (hors fragments) : parties où la rune est prise.
    pub perks: Vec<Rated<u32>>,
    /// Fragments, une liste par ligne (attaque, flexible, défense).
    pub shards: Vec<Vec<Rated<u32>>>,
    pub spells: Vec<Rated<[u32; 2]>>,
    pub skill_orders: Vec<Rated<[Skill; 3]>>,
    pub boots: Vec<Rated<u32>>,
    pub start_items: Vec<Rated<Vec<u32>>>,
    pub item_pairs: Vec<Rated<Vec<u32>>>,
    pub item_triples: Vec<Rated<Vec<u32>>>,
    /// Du premier au cinquième objet légendaire acheté.
    pub item_slots: Vec<Vec<Rated<u32>>>,
    /// Objets légendaires achetés, quelle que soit leur place ; les parties
    /// sur `games`. Vide chez un ancien serveur.
    #[serde(default)]
    pub completed_items: Vec<Rated<u32>>,
    /// Ensembles de quatre et de cinq objets. Vides chez un ancien serveur,
    /// comme les deux listes suivantes.
    #[serde(default)]
    pub item_quads: Vec<Rated<Vec<u32>>>,
    #[serde(default)]
    pub item_quints: Vec<Rated<Vec<u32>>>,
    /// `perks`, séparées selon l'arbre : principal et secondaire.
    #[serde(default)]
    pub primary_perks: Vec<Rated<u32>>,
    #[serde(default)]
    pub secondary_perks: Vec<Rated<u32>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub figures: Option<ChampionFigures>,
    pub by_duration: Vec<DurationPoint>,
    /// Les 30 derniers jours avec des parties, du plus ancien au plus récent.
    pub daily: Vec<DayPoint>,
}

/// Un allié joué avec le champion.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct Synergy {
    pub champion_id: u32,
    pub role: Role,
    pub games: u32,
    /// Winrate des deux champions ensemble.
    pub win_rate: f64,
}

/// `GET /v1/champion/{id}/synergies`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ChampionSynergies {
    pub champion_id: u32,
    pub role: Role,
    pub patch: String,
    #[serde(default)]
    pub from_previous_patch: bool,
    /// Alliés avec assez de parties, du meilleur winrate au moins bon.
    pub partners: Vec<Synergy>,
}

/// Une paire de champions alliés sur deux rôles.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct DuoPair {
    pub first: u32,
    pub second: u32,
    pub games: u32,
    pub win_rate: f64,
    /// Winrate ensemble moins la moyenne des winrates de chacun dans son rôle.
    pub synergy: f64,
}

/// `GET /v1/duo?first=&second=`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct DuoResponse {
    pub patch: String,
    pub bracket: Bracket,
    #[serde(default)]
    pub bracket_max: Option<Tier>,
    pub first: Role,
    pub second: Role,
    /// Les paires avec assez de parties, de la meilleure synergie à la moins
    /// bonne ; pour l'ordre seulement, une synergie vue sur peu de parties
    /// compte moins.
    pub pairs: Vec<DuoPair>,
}
