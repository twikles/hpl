//! Mise à jour automatique : vérification périodique de la dernière Release
//! GitHub (`latest.json`, signé), notification de l'UI et installation.
//!
//! Tout échec (hors ligne, GitHub indisponible…) est journalisé et reste
//! silencieux : une vérification ne doit jamais bloquer ni faire planter HPL.

use hpl_shared::{Language, NativeText};
use serde::Serialize;
use std::path::Path;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

/// Évènement émis quand une mise à jour est trouvée (écouté par `bridge/core.ts`).
pub const UPDATE_EVENT: &str = "hpl://update";
/// Délai avant la première vérification, pour ne pas ralentir le démarrage.
const FIRST_CHECK_DELAY: Duration = Duration::from_secs(20);
/// Intervalle entre deux vérifications.
const CHECK_EVERY: Duration = Duration::from_secs(6 * 3600);

/// Fichier témoin écrit juste avant l'installation. L'installateur relance HPL
/// avec les arguments d'origine, donc avec `--autostart` si HPL avait été
/// lancé par Windows : sans ce témoin, la fenêtre resterait cachée après la
/// mise à jour et l'utilisateur croirait qu'HPL a planté.
const SHOW_MARKER: &str = "show-after-update";

/// Écrit le témoin « montrer la fenêtre au prochain démarrage ».
pub fn write_show_marker(dir: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    std::fs::write(dir.join(SHOW_MARKER), b"")
}

/// Consomme le témoin : `true` s'il existait (il est supprimé).
pub fn take_show_marker(dir: &Path) -> bool {
    std::fs::remove_file(dir.join(SHOW_MARKER)).is_ok()
}

/// La fenêtre doit-elle s'afficher au démarrage ? Oui, sauf lancement
/// automatique par Windows, à moins qu'on sorte d'une mise à jour.
pub fn show_on_startup<I, S>(args: I, autostart_arg: &str, after_update: bool) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    after_update || !args.into_iter().any(|a| a.as_ref() == autostart_arg)
}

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

/// Message (sans détail technique) pour un échec du module.
pub fn user_message(e: &tauri_plugin_updater::Error, language: Language) -> String {
    use tauri_plugin_updater::Error;
    let text = match e {
        Error::Reqwest(_) | Error::Network(_) | Error::ReleaseNotFound => {
            NativeText::UpdateUnreachable
        }
        Error::Minisign(_) | Error::Base64(_) | Error::SignatureUtf8(_) => {
            NativeText::UpdateSignature
        }
        _ => NativeText::UpdateFailed,
    };
    language.text(text).into()
}

fn language(app: &AppHandle) -> Language {
    let core = app.state::<crate::Core>();
    let settings = core.settings.read().unwrap_or_else(|e| e.into_inner());
    settings.language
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
            Err(user_message(&e, language(&app)))
        }
    }
}

/// Commande : télécharge, installe puis relance HPL.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    let language = language(&app);
    let fail = |e: tauri_plugin_updater::Error| {
        tracing::warn!("installation de la mise à jour : {e}");
        user_message(&e, language)
    };
    let update = fetch(&app)
        .await
        .map_err(fail)?
        .ok_or_else(|| language.text(NativeText::UpdateCurrent).to_string())?;
    // Témoin pour réafficher la fenêtre après la relance (voir SHOW_MARKER).
    let marker_dir = app.path().app_config_dir().ok();
    if let Some(dir) = &marker_dir {
        if let Err(e) = write_show_marker(dir) {
            tracing::warn!("témoin de mise à jour : {e}");
        }
    }
    if let Err(e) = update.download_and_install(|_, _| {}, || {}).await {
        if let Some(dir) = &marker_dir {
            take_show_marker(dir);
        }
        return Err(fail(e));
    }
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
    fn autostart_hides_the_window_except_right_after_an_update() {
        let autostart = ["hpl.exe", "--autostart"];
        assert!(!show_on_startup(autostart, "--autostart", false));
        assert!(show_on_startup(autostart, "--autostart", true));
        assert!(show_on_startup(["hpl.exe"], "--autostart", false));
    }

    #[test]
    fn show_marker_is_consumed_once() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("cfg");
        assert!(!take_show_marker(&dir));
        write_show_marker(&dir).unwrap();
        assert!(take_show_marker(&dir));
        assert!(!take_show_marker(&dir));
    }

    #[test]
    fn network_errors_get_a_french_message() {
        let msg = user_message(&tauri_plugin_updater::Error::ReleaseNotFound, Language::Fr);
        assert!(msg.contains("serveur de mises à jour"));
    }
}
