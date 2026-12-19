//! Pages champion servies par le serveur HPL : évolution par patch (P4-05).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Bracket, Role, Tier};

/// Un champion sur un patch (rôle choisi, ou tous rôles confondus).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct PatchPoint {
    pub patch: String,
    pub games: u32,
    pub win_rate: f64,
    pub pick_rate: f64,
    /// Parties où le champion est banni / parties de la tranche, tous rôles
    /// confondus (les bans n'ont pas de rôle), même quand `role` filtre le reste.
    pub ban_rate: f64,
    /// Moins de parties que le minimum du serveur : à lire avec prudence.
    /// Un champion seulement banni sur ce patch a `games = 0` (donc
    /// `low_data` vrai) et `win_rate = pick_rate = 0`.
    #[serde(default)]
    pub low_data: bool,
}

/// `GET /v1/champion/{id}/patches` : la courbe du champion, du plus ancien
/// patch au plus récent (les patchs archivés par le serveur comptent).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ChampionTrend {
    pub champion_id: u32,
    /// `null` : tous les rôles.
    #[serde(default)]
    pub role: Option<Role>,
    pub bracket: Bracket,
    #[serde(default)]
    pub bracket_max: Option<Tier>,
    /// Patchs sans aucune partie du champion absents.
    #[serde(default)]
    pub points: Vec<PatchPoint>,
}
