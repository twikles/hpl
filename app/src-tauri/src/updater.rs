//! Mise à jour automatique : vérification périodique de la dernière Release
//! GitHub (`latest.json`, signé), notification de l'UI et installation.
//!
//! Tout échec (hors ligne, GitHub indisponible…) est journalisé et reste
//! silencieux : une vérification ne doit jamais bloquer ni faire planter HPL.

use serde::Serialize;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::{Update, UpdaterExt};

/// Évènement émis quand une mise à jour est trouvée (écouté par `bridge.ts`).
pub const UPDATE_EVENT: &str = "hpl://update";
/// Délai avant la première vérification, pour ne pas ralentir le démarrage.
const FIRST_CHECK_DELAY: Duration = Duration::from_secs(20);
/// Intervalle entre deux vérifications.
const CHECK_EVERY: Duration = Duration::from_secs(6 * 3600);

/// Mise à jour disponible, telle que vue par l'UI.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct UpdateInfo {
    pub version: String,
    pub notes: Option<String>,
}

impl From<&Update> for UpdateInfo {
    fn from(u: &Update) -> Self {
        UpdateInfo {
            version: u.version.clone(),
            notes: u.body.clone().filter(|n| !n.trim().is_empty()),
        }
    }
}

/// Message français (sans détail technique) pour un échec du module.
pub fn user_message(e: &tauri_plugin_updater::Error) -> String {
    use tauri_plugin_updater::Error;
    match e {
        Error::Reqwest(_) | Error::Network(_) | Error::ReleaseNotFound => {
            "Impossible de joindre le serveur de mises à jour.".into()
        }
        Error::Minisign(_) | Error::Base64(_) | Error::SignatureUtf8(_) => {
            "La signature de la mise à jour est invalide.".into()
        }
        _ => "La mise à jour a échoué.".into(),
    }
}

async fn fetch(app: &AppHandle) -> Result<Option<Update>, tauri_plugin_updater::Error> {
    app.updater()?.check().await
}

/// Commande : cherche une mise à jour. Si elle existe, prévient aussi l'UI.
#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    match fetch(&app).await {
        Ok(update) => {
            let info = update.as_ref().map(UpdateInfo::from);
            if let Some(info) = &info {
                let _ = app.emit(UPDATE_EVENT, info);
            }
            Ok(info)
        }
        Err(e) => {
            tracing::warn!("recherche de mise à jour : {e}");
            Err(user_message(&e))
        }
    }
}

/// Commande : télécharge, installe puis relance HPL.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    let fail = |e: tauri_plugin_updater::Error| {
        tracing::warn!("installation de la mise à jour : {e}");
        user_message(&e)
    };
    let update = fetch(&app)
        .await
        .map_err(fail)?
        .ok_or_else(|| "HPL est déjà à jour.".to_string())?;
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(fail)?;
    tracing::info!("mise à jour {} installée, redémarrage", update.version);
    app.restart()
}

/// Tâche de fond : première vérification après un court délai, puis toutes
/// les 6 heures. Les erreurs sont seulement journalisées.
pub async fn run_periodic(app: AppHandle) {
    tokio::time::sleep(FIRST_CHECK_DELAY).await;
    loop {
        let _ = check_update(app.clone()).await;
        tokio::time::sleep(CHECK_EVERY).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn network_errors_get_a_french_message() {
        let msg = user_message(&tauri_plugin_updater::Error::ReleaseNotFound);
        assert!(msg.contains("serveur de mises à jour"));
    }
}
