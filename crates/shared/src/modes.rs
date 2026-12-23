//! ARAM and Ranked Flex aggregates. The sample is the games of the players the
//! crawler follows (half of them Diamond and above), not a random draw: there
//! is no rank filter, and ARAM has no role.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::Role;

/// A queue collected besides Ranked Solo.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum GameMode {
    Aram,
    Flex,
}

impl GameMode {
    pub fn parse(s: &str) -> Option<GameMode> {
        match s {
            "aram" => Some(GameMode::Aram),
            "flex" => Some(GameMode::Flex),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            GameMode::Aram => "aram",
            GameMode::Flex => "flex",
        }
    }

    /// The match-v5 queue: the only ones ever stored.
    pub fn queue_id(self) -> u32 {
        match self {
            GameMode::Aram => 450,
            GameMode::Flex => 440,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ModeChampion {
    pub champion_id: u32,
    #[ts(type = "number")]
    pub games: u64,
    #[ts(type = "number")]
    pub wins: u64,
    /// Share of the games of the queue (and patch) with this champion.
    pub presence: f64,
    #[ts(type = "number")]
    pub pentas: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ModeTierList {
    pub mode: GameMode,
    /// The only patch counted.
    pub patch: String,
    /// `null`: all roles together, and always in ARAM.
    pub role: Option<Role>,
    /// Games of the queue collected on this patch; 0: nothing yet.
    #[ts(type = "number")]
    pub matches: u64,
    /// Start of the oldest of these games, epoch ms.
    #[ts(type = "number | null")]
    pub since_ms: Option<i64>,
    /// Champions under this many games are left out.
    pub min_games: u32,
    pub champions: Vec<ModeChampion>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ModeChoice {
    /// One item or keystone, or the two summoner spells.
    pub ids: Vec<u32>,
    #[ts(type = "number")]
    pub games: u64,
    #[ts(type = "number")]
    pub wins: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ModeChampionStats {
    pub mode: GameMode,
    pub patch: String,
    pub champion_id: u32,
    pub role: Option<Role>,
    /// Games of the queue collected on this patch; 0: nothing yet.
    #[ts(type = "number")]
    pub matches: u64,
    #[ts(type = "number | null")]
    pub since_ms: Option<i64>,
    #[ts(type = "number")]
    pub games: u64,
    #[ts(type = "number")]
    pub wins: u64,
    pub presence: f64,
    #[ts(type = "number")]
    pub pentas: u64,
    /// Fewer than `min_games` games.
    pub low_data: bool,
    pub min_games: u32,
    /// Choices under this many games are left out.
    pub min_choice_games: u32,
    /// Completed items held at the end of the game: games are read without
    /// their timeline, so there is no purchase order.
    pub final_items: Vec<ModeChoice>,
    pub keystones: Vec<ModeChoice>,
    pub spells: Vec<ModeChoice>,
}

/// What the collection of these queues costs, since the server started.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ModesInfo {
    /// Cap, in percent of the crawler's calls (`MODES_SHARE_PERCENT`).
    pub share_percent: u32,
    #[ts(type = "number")]
    pub aram_calls: u64,
    #[ts(type = "number")]
    pub flex_calls: u64,
}
