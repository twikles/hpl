//! Chiffres (route `/v1/studio`) : des sommes par patch, voie, rang et champion, jamais par
//! joueur ni par partie.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Bracket, Role, Tier};

/// Une mesure des Chiffres. Le nom en requête est [`StudioMetric::as_str`].
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum StudioMetric {
    Kills,
    Deaths,
    Assists,
    Cs,
    Gold,
    Damage,
    DamageTaken,
    Vision,
    Duration,
    WinBlue,
    WinRed,
    WinEarly,
    WinLate,
    SoloKills,
    TimeDead,
    FirstBlood,
    Pentakills,
    ControlWards,
    Plates,
    SkillshotsDodged,
    Pings,
    CastsQ,
    CastsW,
    CastsE,
    CastsR,
    FlashD,
    FlashF,
    WinFlashD,
    WinFlashF,
    Dragons,
    Barons,
    #[serde(rename = "cs_15")]
    Cs15,
    #[serde(rename = "gold_15")]
    Gold15,
    #[serde(rename = "xp_15")]
    Xp15,
    /// (kills + assists) / morts, calculé à la lecture : rien n'est stocké.
    Kda,
    ObjectivesStolen,
    VoidGrubs,
    Heralds,
    SurrenderWin,
    SurrenderLoss,
    GhostCleanse,
}

impl StudioMetric {
    pub const ALL: [StudioMetric; 41] = [
        StudioMetric::Kills,
        StudioMetric::Deaths,
        StudioMetric::Assists,
        StudioMetric::Cs,
        StudioMetric::Gold,
        StudioMetric::Damage,
        StudioMetric::DamageTaken,
        StudioMetric::Vision,
        StudioMetric::Duration,
        StudioMetric::WinBlue,
        StudioMetric::WinRed,
        StudioMetric::WinEarly,
        StudioMetric::WinLate,
        StudioMetric::SoloKills,
        StudioMetric::TimeDead,
        StudioMetric::FirstBlood,
        StudioMetric::Pentakills,
        StudioMetric::ControlWards,
        StudioMetric::Plates,
        StudioMetric::SkillshotsDodged,
        StudioMetric::Pings,
        StudioMetric::CastsQ,
        StudioMetric::CastsW,
        StudioMetric::CastsE,
        StudioMetric::CastsR,
        StudioMetric::FlashD,
        StudioMetric::FlashF,
        StudioMetric::WinFlashD,
        StudioMetric::WinFlashF,
        StudioMetric::Dragons,
        StudioMetric::Barons,
        StudioMetric::Cs15,
        StudioMetric::Gold15,
        StudioMetric::Xp15,
        StudioMetric::Kda,
        StudioMetric::ObjectivesStolen,
        StudioMetric::VoidGrubs,
        StudioMetric::Heralds,
        StudioMetric::SurrenderWin,
        StudioMetric::SurrenderLoss,
        StudioMetric::GhostCleanse,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            StudioMetric::Kills => "kills",
            StudioMetric::Deaths => "deaths",
            StudioMetric::Assists => "assists",
            StudioMetric::Cs => "cs",
            StudioMetric::Gold => "gold",
            StudioMetric::Damage => "damage",
            StudioMetric::DamageTaken => "damage_taken",
            StudioMetric::Vision => "vision",
            StudioMetric::Duration => "duration",
            StudioMetric::WinBlue => "win_blue",
            StudioMetric::WinRed => "win_red",
            StudioMetric::WinEarly => "win_early",
            StudioMetric::WinLate => "win_late",
            StudioMetric::SoloKills => "solo_kills",
            StudioMetric::TimeDead => "time_dead",
            StudioMetric::FirstBlood => "first_blood",
            StudioMetric::Pentakills => "pentakills",
            StudioMetric::ControlWards => "control_wards",
            StudioMetric::Plates => "plates",
            StudioMetric::SkillshotsDodged => "skillshots_dodged",
            StudioMetric::Pings => "pings",
            StudioMetric::CastsQ => "casts_q",
            StudioMetric::CastsW => "casts_w",
            StudioMetric::CastsE => "casts_e",
            StudioMetric::CastsR => "casts_r",
            StudioMetric::FlashD => "flash_d",
            StudioMetric::FlashF => "flash_f",
            StudioMetric::WinFlashD => "win_flash_d",
            StudioMetric::WinFlashF => "win_flash_f",
            StudioMetric::Dragons => "dragons",
            StudioMetric::Barons => "barons",
            StudioMetric::Cs15 => "cs_15",
            StudioMetric::Gold15 => "gold_15",
            StudioMetric::Xp15 => "xp_15",
            StudioMetric::Kda => "kda",
            StudioMetric::ObjectivesStolen => "objectives_stolen",
            StudioMetric::VoidGrubs => "void_grubs",
            StudioMetric::Heralds => "heralds",
            StudioMetric::SurrenderWin => "surrender_win",
            StudioMetric::SurrenderLoss => "surrender_loss",
            StudioMetric::GhostCleanse => "ghost_cleanse",
        }
    }

    pub fn parse(s: &str) -> Option<StudioMetric> {
        Self::ALL.into_iter().find(|m| m.as_str() == s)
    }

    pub fn unit(self) -> StudioUnit {
        use StudioMetric::*;
        match self {
            WinBlue | WinRed | WinEarly | WinLate | FirstBlood | FlashD | FlashF | WinFlashD
            | WinFlashF | SurrenderWin | SurrenderLoss | GhostCleanse => StudioUnit::Percent,
            Duration | TimeDead => StudioUnit::Seconds,
            _ => StudioUnit::Count,
        }
    }

    /// La valeur par minute de jeu a un sens pour celle-ci.
    pub fn per_minute(self) -> bool {
        use StudioMetric::*;
        matches!(
            self,
            Cs | Gold | Damage | DamageTaken | Vision | Pings | CastsQ | CastsW | CastsE | CastsR
        )
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum StudioUnit {
    /// Moyenne par partie.
    Count,
    /// Part entre 0 et 1.
    Percent,
    /// Secondes en moyenne par partie.
    Seconds,
}

/// Lignes par champion, ou par rang.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum StudioBy {
    Champion,
    Tier,
}

impl StudioBy {
    pub fn as_str(self) -> &'static str {
        match self {
            StudioBy::Champion => "champion",
            StudioBy::Tier => "tier",
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct StudioRow {
    /// `Some` quand les lignes sont par champion.
    pub champion_id: Option<u32>,
    /// `Some` quand les lignes sont par rang.
    pub tier: Option<Tier>,
    /// Parties où la donnée existait : propre à chaque mesure.
    pub games: u32,
    /// Moyenne ou part, selon l'unité.
    pub value: f64,
    pub per_minute: Option<f64>,
    /// La même mesure par côté de la carte, sur les parties dont le côté a
    /// été gardé ; absente quand il n'y en a aucune.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub blue: Option<StudioSide>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub red: Option<StudioSide>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct StudioSide {
    pub games: u32,
    pub value: f64,
}

/// `GET /v1/studio?metric=&by=&role=&tier=&max=`. Toutes les lignes, même
/// sous `min_games` : à l'écran de les écarter en le disant.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct StudioResponse {
    pub metric: StudioMetric,
    pub by: StudioBy,
    pub role: Option<Role>,
    pub bracket: Bracket,
    pub bracket_max: Option<Tier>,
    pub patch: String,
    /// Début de la plus ancienne partie comptée pour cette mesure.
    #[ts(type = "number | null")]
    pub since_ms: Option<i64>,
    pub min_games: u32,
    pub unit: StudioUnit,
    pub rows: Vec<StudioRow>,
    /// Patchs que le serveur a, du plus récent au plus ancien ; vide chez un
    /// ancien serveur, qui ne sait pas en choisir un.
    #[serde(default)]
    pub patches: Vec<String>,
}

/// `GET /v1/studio/overview?patch=` : les pages d'ensemble d'un patch, sur les
/// parties déjà analysées. Que des totaux, aucun joueur.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct StudioOverview {
    pub patch: String,
    pub patches: Vec<String>,
    /// Parties analysées du patch.
    pub matches: u32,
    /// Ces parties par rang, du plus bas au plus haut ; un échantillon choisi
    /// par la collecte, pas la répartition des joueurs.
    pub ranks: Vec<StudioRankGames>,
    /// Les champions les plus bannis, du plus au moins.
    pub bans: Vec<StudioBan>,
    /// Parties par heure de début, en UTC (24 cases) ; vide pour un patch
    /// dont les parties ne sont plus gardées.
    pub hours: Vec<u32>,
    /// Icônes de profil les plus portées en haut du classement.
    pub icons: Vec<StudioIcon>,
    /// Joueurs du classement dont l'icône est connue.
    pub icon_players: u32,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct StudioRankGames {
    pub tier: Tier,
    pub games: u32,
}

/// Bannissements : les deux équipes peuvent bannir le même champion.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct StudioBan {
    pub champion_id: u32,
    pub bans: u32,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct StudioIcon {
    pub icon_id: u32,
    pub players: u32,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_metric_has_one_name_in_the_query_and_in_json() {
        for m in StudioMetric::ALL {
            assert_eq!(serde_json::to_value(m).unwrap(), m.as_str(), "{m:?}");
            assert_eq!(StudioMetric::parse(m.as_str()), Some(m));
        }
        assert_eq!(StudioMetric::parse("elo"), None);
        assert_eq!(StudioMetric::Cs15.as_str(), "cs_15");
    }
}
