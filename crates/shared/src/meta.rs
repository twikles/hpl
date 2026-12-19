//! Méta du patch servie par le serveur HPL : tier list (et, plus tard, accueil).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Bracket, Role, Tier};

/// Rang d'un champion dans sa liste (rôle × tranche), du meilleur au moins bon.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, TS)]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum TierGrade {
    S,
    A,
    B,
    C,
    D,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct TierEntry {
    pub champion_id: u32,
    pub role: Role,
    pub games: u32,
    pub win_rate: f64,
    /// Parties où le champion est joué dans ce rôle / parties de la tranche.
    pub pick_rate: f64,
    /// Parties où le champion est banni / parties de la tranche.
    pub ban_rate: f64,
    pub grade: TierGrade,
    /// Note HPL (borne basse de Wilson du winrate + pondération du pickrate).
    pub score: f64,
    /// Écart de winrate avec le patch précédent ; `null` sans patch précédent
    /// exploitable.
    #[serde(default)]
    pub win_rate_delta: Option<f64>,
    /// Écart de pickrate avec le patch précédent ; `null` comme ci-dessus.
    #[serde(default)]
    pub pick_rate_delta: Option<f64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct TierListResponse {
    pub patch: String,
    #[serde(default)]
    pub previous_patch: Option<String>,
    /// `null` : tous les rôles.
    #[serde(default)]
    pub role: Option<Role>,
    pub bracket: Bracket,
    #[serde(default)]
    pub bracket_max: Option<Tier>,
    /// Parties du patch dans la tranche.
    #[ts(type = "number")]
    pub matches: u64,
    /// Meilleurs d'abord ; champions sous le minimum de parties exclus.
    pub entries: Vec<TierEntry>,
}
