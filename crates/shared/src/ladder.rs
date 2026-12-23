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
    /// Compte d'un joueur professionnel de la liste du serveur.
    #[serde(default)]
    pub pro: bool,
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
    /// Les trois premiers des joueurs retenus par les filtres, quelle que soit la page.
    #[serde(default)]
    pub podium: Vec<LadderEntry>,
    /// Les suivants (à partir de la 4e place), page demandée.
    #[serde(default)]
    pub entries: Vec<LadderEntry>,
    /// Le filtre de rôle n'a de sens que si la base connaît des voies
    /// principales ; sinon `role=` est ignoré.
    #[serde(default)]
    pub role_filter_available: bool,
    /// Joueurs de la file dont la voie est connue : les seuls qu'un filtre de
    /// voie peut retrouver.
    #[serde(default)]
    pub role_known: u32,
    /// Des joueurs professionnels figurent dans ce classement.
    #[serde(default)]
    pub pro_available: bool,
    /// Joueurs retenus par les filtres (`total` compte tout le classement).
    #[serde(default)]
    pub matched: u32,
}

/// Un joueur d'apex sur un champion, d'après les parties collectées.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ChampionPlayer {
    /// Place officielle dans le classement solo/duo (1 = premier).
    pub rank: u32,
    pub tier: Tier,
    pub lp: u32,
    /// Riot ID ; `null` tant qu'il n'est pas connu.
    #[serde(default)]
    pub game_name: Option<String>,
    #[serde(default)]
    pub tag_line: Option<String>,
    pub champion_id: u32,
    /// Parties stockées sur ce champion, et les victoires parmi elles.
    pub games: u32,
    pub wins: u32,
    /// Parties stockées du joueur, tous champions.
    pub player_games: u32,
    /// `games / player_games`, entre 0 et 1.
    pub share: f64,
    /// (éliminations + assistances) / morts sur ce champion.
    #[serde(default)]
    pub kda: Option<f32>,
    /// Début de la plus ancienne partie stockée du joueur.
    #[serde(default)]
    #[ts(type = "number | null")]
    pub since_ms: Option<i64>,
    /// Au moins la moitié de ses parties stockées sont sur ce champion.
    pub mostly: bool,
}

/// `GET /v1/champion/{id}/players` et `GET /v1/otps` (solo/duo).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ChampionPlayers {
    /// `None` pour `/v1/otps` (tous champions).
    #[serde(default)]
    pub champion_id: Option<u32>,
    /// Parties minimum sur le champion pour y figurer.
    pub min_games: u32,
    /// Joueurs qui remplissent la condition, avant la limite.
    pub total: u32,
    /// Dans l'ordre du classement officiel.
    pub players: Vec<ChampionPlayer>,
}
