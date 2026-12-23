//! Enregistrements des parties : des fichiers locaux, jamais envoyés.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum RecordingState {
    /// Réglage coupé.
    #[default]
    Off,
    /// Activé, en attente d'une partie.
    Waiting,
    Recording,
    /// La place réservée aux enregistrements est pleine.
    Quota,
    /// Disque presque plein.
    DiskLow,
    /// La capture a échoué pour cette partie.
    Failed,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct RecordingStatus {
    pub state: RecordingState,
    #[ts(type = "number")]
    pub used_bytes: u64,
    #[ts(type = "number")]
    pub max_bytes: u64,
}

/// Un fichier enregistré.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct Recording {
    pub name: String,
    #[ts(type = "number")]
    pub bytes: u64,
    #[ts(type = "number")]
    pub modified_ms: u64,
}
