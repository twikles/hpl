//! Partie en cours d'un joueur (spectator-v5) et détails de ses dix joueurs.
//!
//! Servi par `GET /v1/live/{puuid}` (la partie, 1 appel Riot, cache court) et
//! `GET /v1/live/{puuid}/players` (rang et maîtrise, appels plafonnés).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{RankedEntry, RiotId};

/// Un champion banni.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct LiveBan {
    pub champion_id: u32,
    /// 100 (bleu) ou 200 (rouge).
    pub team_id: u32,
    pub pick_turn: u32,
}

/// Un des dix joueurs de la partie.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct LiveParticipant {
    /// Vide pour un bot.
    pub puuid: String,
    /// Absent si Riot ne le donne pas (bot, ancien format).
    #[serde(default)]
    pub riot_id: Option<RiotId>,
    pub champion_id: u32,
    pub team_id: u32,
    pub spell1_id: u32,
    pub spell2_id: u32,
    #[serde(default)]
    pub profile_icon_id: u32,
    #[serde(default)]
    pub bot: bool,
    /// Rune principale (première rune du joueur), si fournie.
    #[serde(default)]
    pub keystone_id: Option<u32>,
    #[serde(default)]
    pub primary_style: Option<u32>,
    #[serde(default)]
    pub sub_style: Option<u32>,
}

/// La partie en cours.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct LiveGame {
    #[ts(type = "number")]
    pub game_id: u64,
    pub queue_id: u32,
    pub game_mode: String,
    pub map_id: u32,
    /// Début (ms depuis l'époque Unix), 0 tant que la partie n'a pas démarré.
    #[ts(type = "number")]
    pub started_at_ms: u64,
    /// Durée écoulée en secondes selon Riot.
    #[ts(type = "number")]
    pub length_s: u64,
    #[serde(default)]
    pub bans: Vec<LiveBan>,
    pub participants: Vec<LiveParticipant>,
}

/// Maîtrise du champion joué.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct LiveMastery {
    pub level: u32,
    /// 0 = première partie sur ce champion.
    #[ts(type = "number")]
    pub points: u64,
}

/// Rang et maîtrise d'un joueur de la partie ; `None` = non obtenu (bot, quota, erreur).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct LivePlayerDetail {
    pub puuid: String,
    pub solo: Option<RankedEntry>,
    pub flex: Option<RankedEntry>,
    pub mastery: Option<LiveMastery>,
}

/// `GET /v1/live/{puuid}/players`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct LiveDetails {
    #[ts(type = "number")]
    pub game_id: u64,
    pub players: Vec<LivePlayerDetail>,
    /// Vrai si des détails manquent faute de quota ou de temps : l'UI peut
    /// réessayer plus tard.
    pub partial: bool,
}
