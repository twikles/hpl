//! Pro Builds : les parties récentes des comptes pros suivis par le serveur.
//! La liste des comptes vient de Leaguepedia ; aucune réponse ne porte de puuid.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Region, Role};

/// D'où vient la liste des pros : à afficher partout où elle est montrée.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ProSource {
    pub name: String,
    pub url: String,
    pub license: String,
    pub license_url: String,
    /// Date du relevé (`AAAA-MM-JJ`).
    pub fetched: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ProBuild {
    pub player: String,
    pub team: String,
    pub region: Region,
    /// Compte supposé (tag deviné, vérifié Maître+) : à dire à l'écran.
    pub probable: bool,
    /// Rôle joué dans cette partie.
    pub role: Option<Role>,
    pub champion_id: u32,
    pub opponent_champion_id: Option<u32>,
    pub win: bool,
    pub kills: u32,
    pub deaths: u32,
    pub assists: u32,
    pub primary_style_id: u32,
    pub sub_style_id: u32,
    pub perk_ids: Vec<u32>,
    pub shard_ids: Vec<u32>,
    pub spells: [u32; 2],
    /// Inventaire de fin de partie, sans les cases vides ni le bibelot.
    pub items: Vec<u32>,
    pub trinket: Option<u32>,
    pub duration_s: u32,
    #[ts(type = "number")]
    pub played_at_ms: u64,
    pub patch: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ProBuilds {
    pub champion_id: u32,
    /// La plus récente d'abord.
    pub games: Vec<ProBuild>,
    pub source: ProSource,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ProPlayer {
    pub player: String,
    pub team: String,
    /// Rôle annoncé par la source (`Top`, `Jungle`, `Mid`, `Bot`, `Support`).
    pub role: String,
    pub regions: Vec<Region>,
    /// Aucun compte confirmé, seulement des comptes supposés.
    pub probable: bool,
    /// Parties gardées (30 jours au plus).
    pub games: u32,
    #[ts(type = "number | null")]
    pub last_played_ms: Option<u64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct ProList {
    pub players: Vec<ProPlayer>,
    pub source: ProSource,
}
