//! Amis suivis : liste gardée sur le PC (`friends.json`), jamais envoyée au serveur.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::RiotId;

/// Nombre maximal d'amis suivis.
pub const MAX_FRIENDS: usize = 20;

/// Un ami suivi.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct Friend {
    pub puuid: String,
    pub riot_id: RiotId,
    #[serde(default)]
    pub profile_icon_id: u32,
    #[serde(default)]
    #[ts(type = "number")]
    pub added_at_ms: u64,
}
