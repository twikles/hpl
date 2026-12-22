//! Saison d'un joueur : import en arrière-plan de toutes ses parties et bilan
//! par champion et par rôle.
//!
//! Servis par `POST`/`GET /v1/season/{puuid}/import` (demande et progression)
//! et `GET /v1/season/{puuid}?queue=` (bilan).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{ChampionPerformance, RolePerformance};

/// Où en est l'import d'un joueur.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum SeasonImportState {
    /// Personne n'a demandé l'import de ce joueur (ou il a été retiré).
    #[default]
    NotRequested,
    /// La liste des parties de la saison est en cours de lecture : le total
    /// n'est pas encore définitif.
    Listing,
    /// Les parties sont en cours de téléchargement.
    Importing,
    /// Toutes les parties connues sont importées ; les nouvelles suivent.
    Complete,
    /// Le serveur suit déjà le nombre maximal de joueurs.
    Full,
    /// Trop de nouveaux joueurs demandés récemment : réessayer plus tard.
    Throttled,
    /// L'import est désactivé sur ce serveur.
    Disabled,
}

/// Progression de l'import d'un joueur.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct SeasonImport {
    pub state: SeasonImportState,
    /// Début de la saison prise en compte (ms depuis l'époque Unix).
    #[ts(type = "number")]
    pub season_start: i64,
    /// Parties de la saison connues (`imported` + `pending` + `unavailable`).
    pub total: u32,
    pub imported: u32,
    pub pending: u32,
    /// Parties que Riot ne fournit plus ou illisibles.
    pub unavailable: u32,
    /// Vrai quand le plafond de parties par joueur a écarté les plus anciennes.
    pub truncated: bool,
    /// Dernière lecture complète de la liste des parties (ms), `None` avant.
    #[ts(type = "number | null")]
    pub synced_at: Option<i64>,
}

/// Bilan d'un joueur sur les parties importées de la saison (annulées exclues).
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct SeasonStats {
    pub puuid: String,
    /// File filtrée (`queue=` de match-v5), `None` = les files de la Faille de
    /// l'invocateur (400, 420, 430, 440, 490).
    pub queue: Option<u32>,
    pub import: SeasonImport,
    pub games: u32,
    pub wins: u32,
    pub losses: u32,
    pub kills: u32,
    pub deaths: u32,
    pub assists: u32,
    /// (éliminations + assistances) / morts (morts ≥ 1), 0 sans partie.
    pub kda: f32,
    /// Les plus joués d'abord.
    pub champions: Vec<ChampionPerformance>,
    /// Les plus joués d'abord.
    pub roles: Vec<RolePerformance>,
}
