//! État de l'app (LCU, sélection, import) exposé à l'UI.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use ts_rs::TS;

use crate::{Bracket, ChampionStats, Role, Tier};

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
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum StatsErrorKind {
    Unreachable,
    NoData,
    Unauthorized,
    Server,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum LcuState {
    Disconnected,
    Connected,
    ChampSelect,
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

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct AppState {
    pub lcu: LcuState,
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
}
