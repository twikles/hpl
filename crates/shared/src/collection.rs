//! The linked account's champions and skins, read from the local League client
//! only (never sent anywhere), and the copy kept on this PC.

use crate::RiotId;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Skin rarity, from the `rarity` field of the client's game data.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum SkinRarity {
    Standard,
    Rare,
    Epic,
    Legendary,
    Mythic,
    Ultimate,
    Transcendent,
    Exalted,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct CollectionChampion {
    pub id: u32,
    /// Name in the client's language (the UI prefers its own French catalog).
    pub name: String,
    pub owned: bool,
    /// When it was acquired, when the client says so.
    #[serde(default)]
    #[ts(type = "number | null")]
    pub acquired_at_ms: Option<u64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct CollectionWard {
    pub id: u32,
    /// Name in the client's language.
    pub name: String,
    pub owned: bool,
    /// Picture read from the local client, as a `data:` URL.
    #[serde(default)]
    pub image: Option<String>,
}

/// A skin other than the champion's default look.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct CollectionSkin {
    pub id: u32,
    pub champion_id: u32,
    pub name: String,
    pub owned: bool,
    /// `None` when the client's game data could not be read or is unknown.
    #[serde(default)]
    pub rarity: Option<SkinRarity>,
    /// Name of the skin line, in the client's language.
    #[serde(default)]
    pub line: Option<String>,
    /// Retired from the regular shop (the game's « legacy » flag).
    #[serde(default)]
    pub legacy: Option<bool>,
    /// Current base price in the client's shop, in RP. Not what was paid.
    #[serde(default)]
    pub price_rp: Option<u32>,
    #[serde(default)]
    #[ts(type = "number | null")]
    pub acquired_at_ms: Option<u64>,
    /// Belongs to one of the World Championship skin lines.
    #[serde(default)]
    pub worlds: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct Collection {
    #[ts(type = "number")]
    pub captured_at_ms: u64,
    /// Account the collection belongs to.
    pub puuid: String,
    #[serde(default)]
    pub riot_id: Option<RiotId>,
    pub champions: Vec<CollectionChampion>,
    pub skins: Vec<CollectionSkin>,
    /// Ward skins; `None` when the client did not give the list (or for a copy
    /// kept before they were read).
    #[serde(default)]
    pub wards: Option<Vec<CollectionWard>>,
}

/// Why the collection shown is not a fresh read.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum CollectionIssue {
    ClientClosed,
    /// The client is running but did not give a usable answer (yet).
    ReadFailed,
}

/// Answer of `get_collection`. Without `issue`, `collection` was just read;
/// with one, it is the last copy kept on this PC, if any.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct CollectionView {
    pub collection: Option<Collection>,
    pub issue: Option<CollectionIssue>,
}
