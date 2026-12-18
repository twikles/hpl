//! Contrat de données HPL partagé entre le serveur, le cœur de l'app et l'UI.
//!
//! Les types sont exportés vers TypeScript via ts-rs (`cargo test -p hpl-shared`).

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use ts_rs::TS;

mod profile;
pub use profile::*;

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

/// Palier classé Riot (`tier` des endpoints league / ranked), du plus bas au
/// plus haut : l'ordre des variantes est l'ordre des rangs. En JSON, le nom
/// Riot (`"GOLD"`, `"GRANDMASTER"`).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, TS)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum Tier {
    Iron,
    Bronze,
    Silver,
    Gold,
    Platinum,
    Emerald,
    Diamond,
    Master,
    Grandmaster,
    Challenger,
}

/// Tous les paliers, du plus bas au plus haut (`TIERS[t.rank()] == t`).
pub const TIERS: [Tier; 10] = [
    Tier::Iron,
    Tier::Bronze,
    Tier::Silver,
    Tier::Gold,
    Tier::Platinum,
    Tier::Emerald,
    Tier::Diamond,
    Tier::Master,
    Tier::Grandmaster,
    Tier::Challenger,
];

impl Tier {
    /// `"DIAMOND"` → `Diamond` (casse ignorée). `None` pour une valeur
    /// inconnue, vide, `"NONE"` ou `"UNRANKED"` (joueur non classé).
    pub fn from_riot(s: &str) -> Option<Tier> {
        TIERS
            .iter()
            .copied()
            .find(|t| t.as_riot().eq_ignore_ascii_case(s))
    }

    /// Nom Riot : `"IRON"` … `"CHALLENGER"`.
    pub fn as_riot(self) -> &'static str {
        match self {
            Tier::Iron => "IRON",
            Tier::Bronze => "BRONZE",
            Tier::Silver => "SILVER",
            Tier::Gold => "GOLD",
            Tier::Platinum => "PLATINUM",
            Tier::Emerald => "EMERALD",
            Tier::Diamond => "DIAMOND",
            Tier::Master => "MASTER",
            Tier::Grandmaster => "GRANDMASTER",
            Tier::Challenger => "CHALLENGER",
        }
    }

    /// Rang 0 (fer) … 9 (challenger), stocké tel quel en base.
    pub fn rank(self) -> u8 {
        self as u8
    }

    pub fn from_rank(rank: u8) -> Option<Tier> {
        TIERS.get(usize::from(rank)).copied()
    }

    pub fn label_fr(self) -> &'static str {
        match self {
            Tier::Iron => "Fer",
            Tier::Bronze => "Bronze",
            Tier::Silver => "Argent",
            Tier::Gold => "Or",
            Tier::Platinum => "Platine",
            Tier::Emerald => "Émeraude",
            Tier::Diamond => "Diamant",
            Tier::Master => "Maître",
            Tier::Grandmaster => "Grand maître",
            Tier::Challenger => "Challenger",
        }
    }
}

/// Tranche de rang des stats : un palier minimum, « ce palier et au-dessus ».
/// `All` couvre tout, fer et bronze compris. Sans précision, le serveur sert
/// `Diamond` (les stats d'avant les tranches étaient toutes Diamant+).
#[derive(
    Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash, TS,
)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum Bracket {
    All,
    Silver,
    Gold,
    Platinum,
    Emerald,
    #[default]
    Diamond,
    Master,
}

/// Toutes les tranches, de la plus large à la plus haute.
pub const BRACKETS: [Bracket; 7] = [
    Bracket::All,
    Bracket::Silver,
    Bracket::Gold,
    Bracket::Platinum,
    Bracket::Emerald,
    Bracket::Diamond,
    Bracket::Master,
];

impl Bracket {
    /// Valeur du paramètre `tier=` (`"GOLD"`, casse ignorée) ; `None` si inconnue.
    pub fn parse(s: &str) -> Option<Bracket> {
        BRACKETS
            .iter()
            .copied()
            .find(|b| b.as_param().eq_ignore_ascii_case(s))
    }

    /// Forme envoyée dans `tier=` (identique au JSON).
    pub fn as_param(self) -> &'static str {
        match self {
            Bracket::All => "ALL",
            Bracket::Silver => "SILVER",
            Bracket::Gold => "GOLD",
            Bracket::Platinum => "PLATINUM",
            Bracket::Emerald => "EMERALD",
            Bracket::Diamond => "DIAMOND",
            Bracket::Master => "MASTER",
        }
    }

    /// Plus bas palier inclus.
    pub fn min_tier(self) -> Tier {
        match self {
            Bracket::All => Tier::Iron,
            Bracket::Silver => Tier::Silver,
            Bracket::Gold => Tier::Gold,
            Bracket::Platinum => Tier::Platinum,
            Bracket::Emerald => Tier::Emerald,
            Bracket::Diamond => Tier::Diamond,
            Bracket::Master => Tier::Master,
        }
    }

    pub fn contains(self, tier: Tier) -> bool {
        tier >= self.min_tier()
    }

    /// Tranche « mon palier et au-dessus » ; fer/bronze → `All`,
    /// grand maître/challenger → `Master`, non classé → `All`.
    pub fn for_own_tier(tier: Option<Tier>) -> Bracket {
        match tier {
            None | Some(Tier::Iron | Tier::Bronze) => Bracket::All,
            Some(Tier::Silver) => Bracket::Silver,
            Some(Tier::Gold) => Bracket::Gold,
            Some(Tier::Platinum) => Bracket::Platinum,
            Some(Tier::Emerald) => Bracket::Emerald,
            Some(Tier::Diamond) => Bracket::Diamond,
            Some(Tier::Master | Tier::Grandmaster | Tier::Challenger) => Bracket::Master,
        }
    }

    /// Tranche à demander : le choix des réglages, ou (`None` = Auto) celle
    /// du palier du joueur. Ne donne que le palier minimum : voir
    /// [`TierRange::resolve`] pour la tranche complète (Auto est bornée).
    pub fn resolve(setting: Option<Bracket>, own_tier: Option<Tier>) -> Bracket {
        setting.unwrap_or_else(|| Bracket::for_own_tier(own_tier))
    }

    pub fn label_fr(self) -> &'static str {
        match self {
            Bracket::All => "Tous",
            Bracket::Silver => "Argent+",
            Bracket::Gold => "Or+",
            Bracket::Platinum => "Platine+",
            Bracket::Emerald => "Émeraude+",
            Bracket::Diamond => "Diamant+",
            Bracket::Master => "Maître+",
        }
    }
}

/// Tranche réellement demandée : un palier minimum ([`Bracket`]) et,
/// facultatif, un palier maximum inclus. Sans maximum : « ce palier et
/// au-dessus » (les choix explicites des réglages). Auto borne la tranche au
/// palier du joueur et au palier juste au-dessus, pour que les stats
/// ressemblent à ses parties et pas à celles des rangs bien plus hauts.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct TierRange {
    pub min: Bracket,
    pub max: Option<Tier>,
}

impl From<Bracket> for TierRange {
    fn from(min: Bracket) -> Self {
        TierRange { min, max: None }
    }
}

impl TierRange {
    /// Tranche Auto pour le palier du joueur : son palier et celui juste
    /// au-dessus. Fer/bronze → fer–argent, argent → argent–or, …,
    /// émeraude → émeraude–diamant ; diamant → Diamant+ et maître ou plus →
    /// Maître+ (non bornés) ; non classé → tous.
    pub fn for_own_tier(tier: Option<Tier>) -> TierRange {
        let min = Bracket::for_own_tier(tier);
        let max = match tier {
            None => None,
            Some(Tier::Iron | Tier::Bronze) => Some(Tier::Silver),
            Some(Tier::Silver) => Some(Tier::Gold),
            Some(Tier::Gold) => Some(Tier::Platinum),
            Some(Tier::Platinum) => Some(Tier::Emerald),
            Some(Tier::Emerald) => Some(Tier::Diamond),
            Some(_) => None,
        };
        TierRange { min, max }
    }

    /// Le choix des réglages (« X et au-dessus »), ou (`None` = Auto) la
    /// tranche bornée du palier du joueur.
    pub fn resolve(setting: Option<Bracket>, own_tier: Option<Tier>) -> TierRange {
        match setting {
            Some(b) => b.into(),
            None => TierRange::for_own_tier(own_tier),
        }
    }

    /// Rang maximum inclus (9 = challenger sans borne).
    pub fn max_rank(self) -> u8 {
        self.max.unwrap_or(Tier::Challenger).rank()
    }

    pub fn contains(self, tier: Tier) -> bool {
        self.min.contains(tier) && tier.rank() <= self.max_rank()
    }

    /// « Argent–Or », ou le libellé de la tranche sans borne (« Diamant+ »).
    pub fn label_fr(self) -> String {
        match self.max {
            Some(max) => format!("{}–{}", self.min.min_tier().label_fr(), max.label_fr()),
            None => self.min.label_fr().to_string(),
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
    /// Tranche de rang des parties agrégées. Absent chez un serveur d'avant
    /// les tranches, dont les stats sont Diamant+.
    #[serde(default)]
    pub bracket: Bracket,
    /// Palier maximum inclus de la tranche (Auto), `null` sans borne. Absent
    /// chez un serveur qui ne connaît pas les bornes : sa tranche est alors
    /// bien « `bracket` et au-dessus ».
    #[serde(default)]
    pub bracket_max: Option<Tier>,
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
    /// Parties du patch, tous rangs confondus.
    #[ts(type = "number")]
    pub total_matches: u64,
    pub crawler: CrawlerInfo,
    /// Parties du patch par tranche (chaque tranche inclut les rangs au-dessus).
    #[serde(default)]
    #[ts(as = "std::collections::BTreeMap<Bracket, u32>")]
    pub bracket_matches: std::collections::BTreeMap<Bracket, u64>,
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
    /// « Rang des stats » : `None` = Auto (palier solo/duo du joueur).
    /// Absent des réglages écrits avant cette option.
    #[serde(default)]
    pub stats_bracket: Option<Bracket>,
    /// « Mon Riot ID » (`Nom#TAG`), utilisé quand le client League est fermé.
    /// Vide = non renseigné. Absent des réglages écrits avant cette option.
    #[serde(default)]
    pub my_riot_id: String,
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
            .field("stats_bracket", &self.stats_bracket)
            .field("my_riot_id", &self.my_riot_id)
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
            stats_bracket: None,
            my_riot_id: String::new(),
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
    /// Tranche de rang demandée au serveur (réglage, ou Auto résolu).
    pub bracket: Bracket,
    /// Palier maximum inclus de la tranche demandée (Auto), `null` sans borne.
    #[serde(default)]
    pub bracket_max: Option<Tier>,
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

    fn sample_stats() -> ChampionStats {
        fn rated<T>(value: T) -> Rated<T> {
            Rated {
                value,
                games: 10,
                win_rate: 0.5,
            }
        }
        ChampionStats {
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
            bracket: Bracket::Gold,
            bracket_max: None,
        }
    }

    #[test]
    fn wire_format() {
        assert_eq!(serde_json::to_string(&Role::Adc).unwrap(), "\"adc\"");
        let s = sample_stats();
        let j = serde_json::to_string(&s).unwrap();
        assert!(j.contains("\"bracket\":\"GOLD\""), "{j}");
        assert!(j.contains("\"championId\":103"));
        assert!(j.contains("\"fromPreviousPatch\":false"));
        assert!(j.contains("\"skillMaxOrder\":[\"Q\",\"E\",\"W\"]"));
        let back: ChampionStats = serde_json::from_str(&j).unwrap();
        assert_eq!(back, s);
    }

    #[test]
    fn tiers_parse_and_order() {
        assert_eq!(Tier::from_riot("IRON"), Some(Tier::Iron));
        assert_eq!(Tier::from_riot("emerald"), Some(Tier::Emerald));
        assert_eq!(Tier::from_riot("CHALLENGER"), Some(Tier::Challenger));
        assert_eq!(Tier::from_riot(""), None);
        assert_eq!(Tier::from_riot("NONE"), None);
        assert_eq!(Tier::from_riot("UNRANKED"), None);
        assert!(Tier::Iron < Tier::Bronze && Tier::Master < Tier::Challenger);
        assert_eq!(TIERS.len(), 10);
        for (i, t) in TIERS.iter().enumerate() {
            assert_eq!(usize::from(t.rank()), i);
            assert_eq!(Tier::from_rank(t.rank()), Some(*t));
            assert_eq!(Tier::from_riot(t.as_riot()), Some(*t));
        }
        assert_eq!(Tier::from_rank(10), None);
    }

    #[test]
    fn bracket_wire_format_and_default() {
        assert_eq!(Bracket::default(), Bracket::Diamond);
        assert_eq!(serde_json::to_string(&Bracket::All).unwrap(), "\"ALL\"");
        assert_eq!(
            serde_json::to_string(&Bracket::Emerald).unwrap(),
            "\"EMERALD\""
        );
        let b: Bracket = serde_json::from_str("\"GOLD\"").unwrap();
        assert_eq!(b, Bracket::Gold);
        assert_eq!(Bracket::parse("PLATINUM"), Some(Bracket::Platinum));
        assert_eq!(Bracket::parse("master"), Some(Bracket::Master));
        assert_eq!(Bracket::parse("GRANDMASTER"), None);
        assert_eq!(Bracket::parse("IRON"), None);
        assert_eq!(Bracket::parse(""), None);
        assert_eq!(BRACKETS.len(), 7);
    }

    #[test]
    fn bracket_contains_its_tier_and_above() {
        assert_eq!(Bracket::All.min_tier(), Tier::Iron);
        assert_eq!(Bracket::Gold.min_tier(), Tier::Gold);
        assert!(Bracket::Gold.contains(Tier::Platinum));
        assert!(Bracket::Gold.contains(Tier::Gold));
        assert!(!Bracket::Gold.contains(Tier::Silver));
        assert!(Bracket::All.contains(Tier::Iron));
        assert!(Bracket::Master.contains(Tier::Challenger));
        assert!(!Bracket::Master.contains(Tier::Diamond));
    }

    #[test]
    fn own_tier_maps_to_bracket() {
        use Bracket as B;
        let cases = [
            (None, B::All),
            (Some(Tier::Iron), B::All),
            (Some(Tier::Bronze), B::All),
            (Some(Tier::Silver), B::Silver),
            (Some(Tier::Gold), B::Gold),
            (Some(Tier::Platinum), B::Platinum),
            (Some(Tier::Emerald), B::Emerald),
            (Some(Tier::Diamond), B::Diamond),
            (Some(Tier::Master), B::Master),
            (Some(Tier::Grandmaster), B::Master),
            (Some(Tier::Challenger), B::Master),
        ];
        for (tier, want) in cases {
            assert_eq!(Bracket::for_own_tier(tier), want, "{tier:?}");
        }
        // A fixed choice wins over the player's own tier; `None` is « Auto ».
        assert_eq!(
            Bracket::resolve(Some(B::Gold), Some(Tier::Diamond)),
            B::Gold
        );
        assert_eq!(Bracket::resolve(None, Some(Tier::Diamond)), B::Diamond);
        assert_eq!(Bracket::resolve(None, None), B::All);
    }

    #[test]
    fn tier_wire_format() {
        assert_eq!(serde_json::to_string(&Tier::Gold).unwrap(), "\"GOLD\"");
        assert_eq!(
            serde_json::to_string(&Tier::Grandmaster).unwrap(),
            "\"GRANDMASTER\""
        );
        for t in TIERS {
            let json = serde_json::to_string(&t).unwrap();
            assert_eq!(json, format!("\"{}\"", t.as_riot()));
        }
    }

    #[test]
    fn auto_range_is_own_tier_and_the_one_above() {
        use Bracket as B;
        let r = |min, max| TierRange { min, max };
        let cases = [
            (None, r(B::All, None)),
            (Some(Tier::Iron), r(B::All, Some(Tier::Silver))),
            (Some(Tier::Bronze), r(B::All, Some(Tier::Silver))),
            (Some(Tier::Silver), r(B::Silver, Some(Tier::Gold))),
            (Some(Tier::Gold), r(B::Gold, Some(Tier::Platinum))),
            (Some(Tier::Platinum), r(B::Platinum, Some(Tier::Emerald))),
            (Some(Tier::Emerald), r(B::Emerald, Some(Tier::Diamond))),
            (Some(Tier::Diamond), r(B::Diamond, None)),
            (Some(Tier::Master), r(B::Master, None)),
            (Some(Tier::Grandmaster), r(B::Master, None)),
            (Some(Tier::Challenger), r(B::Master, None)),
        ];
        for (tier, want) in cases {
            assert_eq!(TierRange::resolve(None, tier), want, "{tier:?}");
        }
        // An explicit choice stays « X and above ».
        assert_eq!(
            TierRange::resolve(Some(B::Silver), Some(Tier::Silver)),
            r(B::Silver, None)
        );
        let silver = TierRange::for_own_tier(Some(Tier::Silver));
        assert!(silver.contains(Tier::Silver) && silver.contains(Tier::Gold));
        assert!(!silver.contains(Tier::Platinum) && !silver.contains(Tier::Bronze));
        assert_eq!(silver.max_rank(), Tier::Gold.rank());
        assert_eq!(TierRange::from(B::Gold).max_rank(), Tier::Challenger.rank());
        assert_eq!(silver.label_fr(), "Argent–Or");
        assert_eq!(
            TierRange::for_own_tier(Some(Tier::Iron)).label_fr(),
            "Fer–Argent"
        );
        assert_eq!(TierRange::from(B::Diamond).label_fr(), "Diamant+");
    }

    #[test]
    fn bracket_labels_fr() {
        let labels: Vec<_> = BRACKETS.iter().map(|b| b.label_fr()).collect();
        assert_eq!(
            labels,
            [
                "Tous",
                "Argent+",
                "Or+",
                "Platine+",
                "Émeraude+",
                "Diamant+",
                "Maître+"
            ]
        );
    }

    #[test]
    fn settings_without_stats_bracket_still_load() {
        // A settings.json written before the « Rang des stats » option.
        let old = r#"{"serverUrl":"http://nas:8787","accessKey":"k","autoImport":false,
            "flashKey":"D","launchAtStartup":false}"#;
        let s: Settings = serde_json::from_str(old).unwrap();
        assert_eq!(s.stats_bracket, None, "Auto by default");
        assert_eq!(s.my_riot_id, "", "no Riot ID by default");
        assert_eq!(s.server_url, "http://nas:8787");
        assert!(!s.auto_import);
        let j = serde_json::to_string(&Settings {
            stats_bracket: Some(Bracket::Gold),
            ..Settings::default()
        })
        .unwrap();
        assert!(j.contains("\"statsBracket\":\"GOLD\""), "{j}");
    }

    #[test]
    fn champion_stats_bracket_defaults_to_diamond() {
        // Servers older than the brackets send no `bracket`: their data is Diamant+.
        let mut v = serde_json::to_value(sample_stats()).unwrap();
        v.as_object_mut().unwrap().remove("bracket");
        v.as_object_mut().unwrap().remove("bracketMax");
        let back: ChampionStats = serde_json::from_value(v).unwrap();
        assert_eq!(back.bracket, Bracket::Diamond);
        assert_eq!(back.bracket_max, None);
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
        assert_eq!(d.stats_bracket, None);
        assert_eq!(API_KEY_HEADER, "x-hpl-key");
    }
}
