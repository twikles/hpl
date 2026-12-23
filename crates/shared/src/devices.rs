//! Appareils approuvés : ce que l'appli présente au serveur et ce qu'il répond.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Secret propre à l'appareil, que le serveur ne garde que haché.
pub const DEVICE_HEADER: &str = "x-hpl-device";
/// Nom du PC, pour que l'administrateur le reconnaisse.
pub const DEVICE_NAME_HEADER: &str = "x-hpl-device-name";

/// Réglage `DEVICE_GATE` du serveur.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum DeviceGate {
    /// Rien n'est enregistré ni bloqué.
    #[default]
    Off,
    /// Les appareils sont enregistrés, rien n'est bloqué.
    Observe,
    /// Seuls les appareils approuvés (ou une clé d'accès) passent.
    Enforce,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub enum DeviceStatus {
    Pending,
    Approved,
    Revoked,
}

/// `GET /v1/device` : l'appareil qui demande.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct DeviceState {
    pub gate: DeviceGate,
    /// Absent : non enregistré (porte fermée, ou trop d'inscriptions).
    pub status: Option<DeviceStatus>,
    /// Code court à donner à l'administrateur.
    pub code: String,
    pub admin: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct DeviceEntry {
    pub code: String,
    pub name: String,
    pub status: DeviceStatus,
    pub admin: bool,
    pub created_at: String,
    pub last_seen_at: String,
}

/// `GET /v1/devices`, pour l'appareil administrateur.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../app/ui/src/generated/")]
pub struct DeviceList {
    pub gate: DeviceGate,
    pub devices: Vec<DeviceEntry>,
    /// Demandes sans clé venues d'applis trop anciennes pour se présenter,
    /// depuis le démarrage du serveur.
    #[ts(type = "number")]
    pub old_app_requests: u64,
}
