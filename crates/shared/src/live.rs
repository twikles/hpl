//! Partie en cours d'un joueur (spectator-v5) et détails de ses dix joueurs.
//!
//! Servi par `GET /v1/live/{puuid}` (la partie, 1 appel Riot, cache court) et
//! `GET /v1/live/{puuid}/players` (rang et maîtrise, appels plafonnés).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{GameflowPhase, RankedEntry, RiotId};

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
    /// Voie du joueur. Le serveur la devine (Châtiment et voies habituelles du
    /// champion, Riot ne la lui donne pas) ; l'application la remplace par la
    /// vraie dans la partie du joueur, voir `role_sure`.
    /// Absente hors Faille, sans données, ou d'un ancien serveur.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub role: Option<crate::Role>,
    /// `Some(true)` : lue dans la sélection ou dans le jeu ; sinon devinée, ou
    /// choisie à la main.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub role_sure: Option<bool>,
}

/// Un joueur de mon équipe à la fin de la sélection.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DraftSeat {
    pub champion_id: u32,
    /// Voie attribuée, échanges compris ; pour moi, celle que j'ai choisie.
    pub role: Option<crate::Role>,
    pub me: bool,
}

/// Voie choisie à la main pendant une partie.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ChosenLane {
    pub game_id: u64,
    pub team_id: u32,
    pub champion_id: u32,
    pub role: crate::Role,
}

/// Ce que l'application sait des voies de la partie en cours.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct KnownLanes {
    pub chosen: Option<ChosenLane>,
    pub draft: Vec<DraftSeat>,
}

impl KnownLanes {
    /// Ma voie avec ce champion : choisie en partie, sinon celle de la sélection.
    pub fn mine(&self, champion_id: u32) -> Option<crate::Role> {
        self.chosen
            .filter(|c| c.champion_id == champion_id)
            .map(|c| c.role)
            .or_else(|| {
                self.draft
                    .iter()
                    .find(|s| s.me && s.champion_id == champion_id)
                    .and_then(|s| s.role)
            })
    }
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

/// Ce que le tableau des scores du jeu montre d'un joueur, lu sur ce PC (Live
/// Client Data API). Aucun nom : un joueur est désigné par son équipe et son champion.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct LiveBoardSeat {
    pub team_id: u32,
    pub champion_id: u32,
    pub level: u32,
    pub kills: u32,
    pub deaths: u32,
    pub assists: u32,
    /// Sbires et monstres.
    pub cs: u32,
    /// Sept emplacements, 0 = vide, le dernier pour la balise.
    pub items: Vec<u32>,
}

/// Le champion importé pour la partie en cours (commande `get_current_pick`).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct CurrentPick {
    pub champion_id: u32,
    pub role: crate::Role,
}

impl CurrentPick {
    /// `held` : champion et voie du dernier import. `None` hors partie, même si
    /// l'import est encore gardé.
    pub fn of(phase: &GameflowPhase, held: Option<(u32, crate::Role)>) -> Option<Self> {
        held.filter(|_| Self::playing(phase))
            .map(|(champion_id, role)| Self { champion_id, role })
    }

    /// Une partie tourne (ou se charge) d'après le client.
    pub fn playing(phase: &GameflowPhase) -> bool {
        match phase {
            GameflowPhase::InProgress => true,
            GameflowPhase::Other(p) => p == "GameStart" || p == "Reconnect",
            _ => false,
        }
    }
}

#[cfg(test)]
mod pick_tests {
    use super::*;

    #[test]
    fn the_current_pick_is_only_known_during_a_game() {
        let held = Some((103, crate::Role::Mid));
        let during = |phase| CurrentPick::of(&phase, held);
        assert_eq!(
            during(GameflowPhase::InProgress),
            Some(CurrentPick {
                champion_id: 103,
                role: crate::Role::Mid
            })
        );
        assert!(during(GameflowPhase::Other("GameStart".into())).is_some());
        assert!(during(GameflowPhase::Other("Reconnect".into())).is_some());
        assert_eq!(during(GameflowPhase::Idle), None);
        assert_eq!(during(GameflowPhase::ChampSelect), None);
        assert_eq!(CurrentPick::of(&GameflowPhase::InProgress, None), None);
    }
}
