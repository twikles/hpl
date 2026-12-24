//! Pages champion servies par le serveur HPL : évolution par patch (P4-05).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Bracket, CounterStep, Role, Tier};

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

/// Un adversaire de voie.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct Matchup {
    pub opponent_id: u32,
    /// Parties du champion contre cet adversaire, sur la même voie.
    pub games: u32,
    /// Winrate **du champion demandé** dans ce duel.
    pub win_rate: f64,
    /// Sur demande de duels élargis : l'étape qui atteint le seuil.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub step: Option<CounterStep>,
}

/// `GET /v1/champion/{id}/matchups` : duels de voie du champion.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct MatchupsResponse {
    pub champion_id: u32,
    pub role: Role,
    pub patch: String,
    /// Les chiffres sont ceux du patch précédent (le courant en a trop peu).
    #[serde(default)]
    pub from_previous_patch: bool,
    pub bracket: Bracket,
    #[serde(default)]
    pub bracket_max: Option<Tier>,
    /// Parties du champion à ce rôle, tous adversaires confondus.
    pub games: u32,
    /// Adversaires avec assez de parties, du plus favorable au moins favorable.
    #[serde(default)]
    pub matchups: Vec<Matchup>,
    /// Les 5 duels les plus nettement favorables (winrate > 50 %, parties
    /// pesées).
    #[serde(default)]
    pub best: Vec<Matchup>,
    /// Les 5 duels les plus nettement défavorables (winrate < 50 %, parties
    /// pesées), du plus net au moins net.
    #[serde(default)]
    pub worst: Vec<Matchup>,
}
