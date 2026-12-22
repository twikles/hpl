//! Note personnelle sur un joueur : gardée sur le PC, jamais envoyée au serveur.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct PlayerNote {
    pub text: String,
    /// Dernière modification (ms depuis l'époque Unix).
    #[ts(type = "number")]
    pub updated_at_ms: u64,
}
