//! État de l'app (LCU, sélection, import) exposé à l'UI.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use ts_rs::TS;

use crate::{Bracket, BuildChoice, ChampionStats, Draft, Role, Tier};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct Selection {
    #[ts(type = "number")]
    pub game_id: u64,
    pub champion_id: u32,
    pub role: Option<Role>,
    pub locked: bool,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum PartResult {
    Ok,
    Error,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ImportResult {
    pub runes: PartResult,
    pub spells: PartResult,
    pub items: PartResult,
    /// Pourquoi les runes ont échoué, en clair pour le joueur.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub runes_error: Option<String>,
    /// Idem pour les sorts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub spells_error: Option<String>,
    /// Idem pour les objets.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub items_error: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum StatsErrorKind {
    Unreachable,
    NoData,
    Unauthorized,
    Server,
    /// Trop de demandes pour le moment (limite du serveur).
    RateLimited,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum LcuState {
    Disconnected,
    Connected,
    ChampSelect,
}

/// Phase of the League client's gameflow (`/lol-gameflow/v1/gameflow-phase`).
/// Phases HPL does not model (`GameStart`, `Reconnect`, future ones...) are
/// kept verbatim in `Other` instead of being dropped.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum GameflowPhase {
    /// LCU value `None`: nothing going on (also used while disconnected).
    #[default]
    Idle,
    Lobby,
    Matchmaking,
    ReadyCheck,
    ChampSelect,
    InProgress,
    EndOfGame,
    Other(String),
}

impl GameflowPhase {
    /// Maps the LCU phase string; unknown values never fail.
    pub fn from_lcu(name: &str) -> Self {
        match name {
            "None" => Self::Idle,
            "Lobby" => Self::Lobby,
            "Matchmaking" => Self::Matchmaking,
            "ReadyCheck" => Self::ReadyCheck,
            "ChampSelect" => Self::ChampSelect,
            "InProgress" => Self::InProgress,
            "EndOfGame" => Self::EndOfGame,
            other => Self::Other(other.to_string()),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct Labels {
    pub champion_name: String,
    /// Square portrait URL, empty when unknown.
    pub champion_image: String,
    /// Splash art URL (UI backdrop), empty when unknown.
    #[serde(default)]
    pub champion_splash: String,
    #[ts(type = "Record<number, string>")]
    pub rune_names: HashMap<u32, String>,
    #[ts(type = "Record<number, string>")]
    pub item_names: HashMap<u32, String>,
    #[ts(type = "Record<number, string>")]
    pub spell_names: HashMap<u32, String>,
    /// Icon URLs, same ids as the name maps; ids without a known icon are left
    /// out (the UI falls back to a glyph).
    #[serde(default)]
    #[ts(type = "Record<number, string>")]
    pub rune_icons: HashMap<u32, String>,
    #[serde(default)]
    #[ts(type = "Record<number, string>")]
    pub item_icons: HashMap<u32, String>,
    #[serde(default)]
    #[ts(type = "Record<number, string>")]
    pub spell_icons: HashMap<u32, String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct LastImport {
    #[ts(type = "number")]
    pub at_ms: u64,
    pub result: ImportResult,
}

/// Modes played away from Summoner's Rift: its builds are never imported there.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum OffRiftMode {
    /// Howling Abyss queues: the server's ARAM figures.
    Aram,
    /// Arena: HPL has no figure for it.
    Arena,
}

impl OffRiftMode {
    /// `None` on Summoner's Rift and for unknown queues.
    pub fn of_queue(queue_id: u32) -> Option<Self> {
        match queue_id {
            // Butcher's Bridge, ARAM, ARAM Clash, ARAM: Mayhem.
            100 | 450 | 720 | 2400 => Some(Self::Aram),
            1700 | 1710 => Some(Self::Arena),
            _ => None,
        }
    }
}

/// The most played ARAM choices of a champion. No rune page: the server only
/// counts keystones there.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct AramBuild {
    pub champion_id: u32,
    pub patch: String,
    /// ARAM games of this champion behind these choices.
    pub games: u32,
    pub low_data: bool,
    pub spells: Option<[u32; 2]>,
    /// Completed items, the most held first (no purchase order).
    pub items: Vec<u32>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct OffRift {
    pub mode: OffRiftMode,
    /// `None` while it loads, or when there is none (`stats_error`, Arena).
    pub build: Option<AramBuild>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct AppState {
    pub lcu: LcuState,
    /// Gameflow phase reported by the client (`Idle` while disconnected).
    #[serde(default)]
    pub phase: GameflowPhase,
    /// Queue of the current game (`/lol-gameflow/v1/session`), when known.
    #[serde(default)]
    pub queue_id: Option<u32>,
    pub selection: Option<Selection>,
    pub role: Option<Role>,
    pub stats: Option<ChampionStats>,
    pub stats_error: Option<StatsErrorKind>,
    pub loading: bool,
    pub last_import: Option<LastImport>,
    pub labels: Option<Labels>,
    pub patch: Option<String>,
    /// Tranche de rang demandée au serveur (réglage, ou Auto résolu).
    pub bracket: Bracket,
    /// Palier maximum inclus de la tranche demandée (Auto), `null` sans borne.
    #[serde(default)]
    pub bracket_max: Option<Tier>,
    /// Les stats affichées sont les dernières reçues : le serveur ne répond pas.
    #[serde(default)]
    pub stats_cached: bool,
    /// Équipes et minuteur pendant la sélection ; `None` en dehors.
    #[serde(default)]
    pub draft: Option<Draft>,
    /// Build choisi à l'écran pour le champion en cours.
    #[serde(default)]
    pub build_choice: BuildChoice,
    /// Set for a champion picked off Summoner's Rift; `stats` stays `None`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub off_rift: Option<OffRift>,
    /// What was last written into the client, variant included: the overlay's
    /// build once the champion select is gone. Never sent to the UI.
    #[serde(skip)]
    #[ts(skip)]
    pub imported_build: Option<ChampionStats>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gameflow_phase_maps_lcu_names_and_keeps_unknown_ones() {
        assert_eq!(GameflowPhase::from_lcu("None"), GameflowPhase::Idle);
        assert_eq!(
            GameflowPhase::from_lcu("ReadyCheck"),
            GameflowPhase::ReadyCheck
        );
        assert_eq!(
            GameflowPhase::from_lcu("EndOfGame"),
            GameflowPhase::EndOfGame
        );
        assert_eq!(
            GameflowPhase::from_lcu("WaitingForStats"),
            GameflowPhase::Other("WaitingForStats".into())
        );
        assert_eq!(
            GameflowPhase::from_lcu(""),
            GameflowPhase::Other(String::new())
        );
    }

    #[test]
    fn gameflow_phase_serializes_for_the_ui() {
        assert_eq!(
            serde_json::to_string(&GameflowPhase::ChampSelect).unwrap(),
            "\"champSelect\""
        );
        assert_eq!(
            serde_json::to_string(&GameflowPhase::Other("Reconnect".into())).unwrap(),
            "{\"other\":\"Reconnect\"}"
        );
    }
}
