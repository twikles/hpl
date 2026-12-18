//! Contrat de données HPL partagé entre le serveur, le cœur de l'app et l'UI.
//!
//! Les types sont exportés vers TypeScript via ts-rs (`cargo test -p hpl-shared`).

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use ts_rs::TS;

pub const API_KEY_HEADER: &str = "x-hpl-key";

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum Role {
    Top,
    Jungle,
    Mid,
    Adc,
    Support,
}

pub const ROLES: [Role; 5] = [Role::Top, Role::Jungle, Role::Mid, Role::Adc, Role::Support];

impl Role {
    /// Valeurs `teamPosition` de Riot : TOP JUNGLE MIDDLE BOTTOM UTILITY.
    pub fn from_team_position(p: &str) -> Option<Role> {
        match p {
            "TOP" => Some(Role::Top),
            "JUNGLE" => Some(Role::Jungle),
            "MIDDLE" => Some(Role::Mid),
            "BOTTOM" => Some(Role::Adc),
            "UTILITY" => Some(Role::Support),
            _ => None,
        }
    }

    /// Valeurs `assignedPosition` du LCU : top jungle middle bottom utility.
    pub fn from_assigned_position(p: &str) -> Option<Role> {
        match p {
            "top" => Some(Role::Top),
            "jungle" => Some(Role::Jungle),
            "middle" => Some(Role::Mid),
            "bottom" => Some(Role::Adc),
            "utility" => Some(Role::Support),
            _ => None,
        }
    }

    pub fn label_fr(self) -> &'static str {
        match self {
            Role::Top => "Top",
            Role::Jungle => "Jungle",
            Role::Mid => "Mid",
            Role::Adc => "ADC",
            Role::Support => "Support",
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum Skill {
    Q,
    W,
    E,
    R,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct RunePage {
    pub primary_style_id: u32,
    pub sub_style_id: u32,
    /// 6 runes.
    pub perk_ids: Vec<u32>,
    /// 3 fragments.
    pub shard_ids: Vec<u32>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct Rated<T> {
    pub value: T,
    pub games: u32,
    pub win_rate: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ChampionStats {
    pub champion_id: u32,
    pub role: Role,
    pub patch: String,
    pub from_previous_patch: bool,
    pub low_data: bool,
    pub games: u32,
    pub win_rate: f64,
    pub pick_rate: f64,
    pub ban_rate: f64,
    pub runes: Rated<RunePage>,
    pub spells: Rated<[u32; 2]>,
    pub start_items: Rated<Vec<u32>>,
    pub core_items: Rated<Vec<u32>>,
    pub core_timings_min: Vec<u32>,
    pub boots: Option<Rated<u32>>,
    /// 11 premiers niveaux.
    pub skill_path: Rated<Vec<Skill>>,
    pub skill_max_order: [Skill; 3],
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum CrawlerStatus {
    Ok,
    AuthError,
    RateLimited,
    Idle,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct CrawlerInfo {
    pub status: CrawlerStatus,
    pub last_match_at: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct MetaResponse {
    pub patch: String,
    pub region: String,
    #[ts(type = "number")]
    pub total_matches: u64,
    pub crawler: CrawlerInfo,
}

/// Complète un début de parcours de compétences jusqu'au niveau 18.
///
/// R aux niveaux 6/11/16 (tant qu'il a moins de 3 points), sinon la première
/// compétence de `max_order` qui a moins de 5 points.
pub fn complete_skill_path(prefix: &[Skill], max_order: [Skill; 3]) -> Vec<Skill> {
    let mut path: Vec<Skill> = prefix.to_vec();
    let count = |path: &[Skill], s: Skill| path.iter().filter(|x| **x == s).count();
    while path.len() < 18 {
        let level = path.len() + 1;
        let next = if matches!(level, 6 | 11 | 16) && count(&path, Skill::R) < 3 {
            Skill::R
        } else {
            max_order
                .iter()
                .copied()
                .find(|s| count(&path, *s) < 5)
                .unwrap_or(max_order[0])
        };
        path.push(next);
    }
    path
}

// ---- Types côté app (lcu, src-tauri, UI) ----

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
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum FlashKey {
    D,
    F,
}

// Debug is written by hand (below): the access key never reaches logs.
#[derive(Serialize, Deserialize, Clone, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct Settings {
    pub server_url: String,
    pub access_key: String,
    pub auto_import: bool,
    pub flash_key: FlashKey,
    pub launch_at_startup: bool,
}

impl std::fmt::Debug for Settings {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let key = if self.access_key.is_empty() {
            ""
        } else {
            "***"
        };
        f.debug_struct("Settings")
            .field("server_url", &self.server_url)
            .field("access_key", &key)
            .field("auto_import", &self.auto_import)
            .field("flash_key", &self.flash_key)
            .field("launch_at_startup", &self.launch_at_startup)
            .finish()
    }
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            server_url: "http://localhost:8787".to_string(),
            access_key: String::new(),
            auto_import: true,
            flash_key: FlashKey::F,
            launch_at_startup: true,
        }
    }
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
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roles_from_positions() {
        assert_eq!(Role::from_team_position("MIDDLE"), Some(Role::Mid));
        assert_eq!(Role::from_team_position("UTILITY"), Some(Role::Support));
        assert_eq!(Role::from_team_position(""), None);
        assert_eq!(Role::from_assigned_position("bottom"), Some(Role::Adc));
        assert_eq!(Role::from_assigned_position(""), None);
    }

    #[test]
    fn skill_path_completion() {
        use Skill::*;
        let p = complete_skill_path(&[Q, W, E, Q, Q, R, Q, E, Q, E, R], [Q, E, W]);
        assert_eq!(
            p.iter().map(|s| format!("{s:?}")).collect::<String>(),
            "QWEQQRQEQEREEWWRWW"
        );
        let p = complete_skill_path(&[], [Q, W, E]);
        assert_eq!(p.len(), 18);
        for i in [5, 10, 15] {
            assert_eq!(p[i], R);
        }
        assert_eq!(p.iter().filter(|s| **s == Q).count(), 5);
    }

    #[test]
    fn wire_format() {
        assert_eq!(serde_json::to_string(&Role::Adc).unwrap(), "\"adc\"");
        fn rated<T>(value: T) -> Rated<T> {
            Rated {
                value,
                games: 10,
                win_rate: 0.5,
            }
        }
        let s = ChampionStats {
            champion_id: 103,
            role: Role::Mid,
            patch: "14.1".into(),
            from_previous_patch: false,
            low_data: false,
            games: 100,
            win_rate: 0.52,
            pick_rate: 0.1,
            ban_rate: 0.05,
            runes: rated(RunePage {
                primary_style_id: 8100,
                sub_style_id: 8200,
                perk_ids: vec![1, 2, 3, 4, 5, 6],
                shard_ids: vec![7, 8, 9],
            }),
            spells: rated([4, 14]),
            start_items: rated(vec![1056]),
            core_items: rated(vec![6655]),
            core_timings_min: vec![10],
            boots: None,
            skill_path: rated(vec![Skill::Q]),
            skill_max_order: [Skill::Q, Skill::E, Skill::W],
        };
        let j = serde_json::to_string(&s).unwrap();
        assert!(j.contains("\"championId\":103"));
        assert!(j.contains("\"fromPreviousPatch\":false"));
        assert!(j.contains("\"skillMaxOrder\":[\"Q\",\"E\",\"W\"]"));
        let back: ChampionStats = serde_json::from_str(&j).unwrap();
        assert_eq!(back, s);
    }

    #[test]
    fn settings_debug_never_shows_access_key() {
        let s = Settings {
            access_key: "tres-secret".into(),
            ..Settings::default()
        };
        let dbg = format!("{s:?}");
        assert!(!dbg.contains("tres-secret"), "{dbg}");
        assert!(dbg.contains("server_url"), "{dbg}");
    }

    #[test]
    fn settings_default() {
        let d = Settings::default();
        assert_eq!(d.server_url, "http://localhost:8787");
        assert_eq!(d.access_key, "");
        assert!(d.auto_import && d.launch_at_startup);
        assert_eq!(d.flash_key, FlashKey::F);
        assert_eq!(API_KEY_HEADER, "x-hpl-key");
    }
}
