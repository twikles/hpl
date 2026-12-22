//! Classements Challenger / Grand Maître / Maître servis par le serveur HPL.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Role, Tier};

/// File classée d'un classement. En JSON et dans `queue=` : `solo`, `flex`.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, Hash, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum LadderQueue {
    #[default]
    Solo,
    Flex,
}

impl LadderQueue {
    /// Valeur du paramètre `queue=` ; `None` si inconnue.
    pub fn parse(s: &str) -> Option<LadderQueue> {
        match s.to_ascii_lowercase().as_str() {
            "solo" => Some(LadderQueue::Solo),
            "flex" => Some(LadderQueue::Flex),
            _ => None,
        }
    }

    /// Nom de la file chez Riot (league-v4).
    pub fn riot_name(self) -> &'static str {
        match self {
            LadderQueue::Solo => "RANKED_SOLO_5x5",
            LadderQueue::Flex => "RANKED_FLEX_SR",
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct LadderEntry {
    /// Place dans tout le classement de la file (1 = premier), même filtré.
    pub rank: u32,
    pub puuid: String,
    /// Riot ID ; `null` tant que le serveur ne l'a pas résolu (jamais bloquant).
    #[serde(default)]
    pub game_name: Option<String>,
    #[serde(default)]
    pub tag_line: Option<String>,
    /// Challenger, Grand Maître ou Maître.
    pub tier: Tier,
    pub lp: u32,
    pub wins: u32,
    pub losses: u32,
    pub games: u32,
    pub win_rate: f64,
    /// Icône de profil, seulement pour le podium et une fois connue.
    #[serde(default)]
    pub profile_icon_id: Option<u32>,
    /// Voie principale, seulement si la base la connaît.
    #[serde(default)]
    pub main_role: Option<Role>,
    /// Champions les plus joués, seulement s'ils sont connus de la base.
    #[serde(default)]
    pub top_champions: Vec<u32>,
    /// (éliminations + assistances) / morts sur les parties de la file déjà
    /// stockées, seulement quand il y en a assez.
    #[serde(default)]
    pub kda: Option<f32>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct LadderResponse {
    pub queue: LadderQueue,
    /// Plateforme Riot (`euw1`).
    pub region: String,
    /// Dernière mise à jour des listes (ms depuis l'époque) ; `null` avant la
    /// première récupération.
    #[serde(default)]
    #[ts(type = "number | null")]
    pub updated_at: Option<i64>,
    /// Joueurs du classement de la file.
    pub total: u32,
    /// Les trois premiers (toujours, quels que soient le filtre et la page).
    #[serde(default)]
    pub podium: Vec<LadderEntry>,
    /// Les suivants (à partir de la 4e place), page demandée.
    #[serde(default)]
    pub entries: Vec<LadderEntry>,
    /// Le filtre de rôle n'a de sens que si la base connaît des voies
    /// principales ; sinon `role=` est ignoré.
    #[serde(default)]
    pub role_filter_available: bool,
}
