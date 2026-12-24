//! Mise à jour automatique : recherche de la dernière Release GitHub
//! (`latest.json`, signé), téléchargement en arrière-plan, installation à la
//! fermeture ou au lancement suivant. Les décisions sont dans
//! `hpl_lcu::update` ; ici, seulement leur application.
//!
//! Tout échec (hors ligne, GitHub indisponible…) est journalisé et reste
//! silencieux : une vérification ne doit jamais bloquer ni faire planter HPL.

use hpl_lcu::update::{
    busy, check_due, check_timeout, client_may_be_in_game, install_blocked, UpdateStore,
    DOWNLOAD_TIMEOUT,
};
use hpl_lcu::{discover_credentials, ensure_crypto_provider, LcuClient};
use hpl_shared::{Language, NativeText, UpdateMode};
use serde::Serialize;
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::Notify;

/// Évènement émis quand une mise à jour est trouvée (écouté par `bridge/core.ts`).
pub const UPDATE_EVENT: &str = "hpl://update";
/// Délai avant la première vérification, pour ne pas ralentir le démarrage.
const FIRST_CHECK_DELAY: Duration = Duration::from_secs(20);
/// Rythme auquel la tâche de fond regarde s'il y a quelque chose à faire.
const TICK: Duration = Duration::from_secs(60);
/// Au lancement et à la fermeture, au plus ce temps pour joindre GitHub : hors
/// ligne, HPL s'ouvre ou se ferme normalement.
const APPLY_TIMEOUT: Duration = Duration::from_secs(4);

/// Version trouvée et réveil de la tâche de fond.
#[derive(Default)]
pub struct Updates {
    found: Mutex<Option<UpdateInfo>>,
    /// Retour sur la fenêtre.
    pub focus: Notify,
}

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

async fn fetch(
    app: &AppHandle,
    timeout: Option<Duration>,
) -> Result<Option<Update>, tauri_plugin_updater::Error> {
    // Remplace le nettoyage du plugin, fait avant de savoir si l'installateur
    // démarre : en cas d'échec, fenêtre et icône auraient disparu.
    let handle = app.clone();
    let builder = app
        .updater_builder()
        .on_before_exit(move || crate::recording::shutdown(&handle))
        .timeout(check_timeout(timeout));
    let mut found = builder.build()?.check().await?;
    // Le greffon applique aussi le délai de la vérification au téléchargement :
    // sans ceci, un installateur long à venir échouerait à chaque fois.
    if let Some(update) = &mut found {
        update.timeout = Some(DOWNLOAD_TIMEOUT);
    }
    Ok(found)
}

fn store(app: &AppHandle) -> UpdateStore {
    UpdateStore::new(app.state::<crate::Core>().config_dir.clone())
}

fn current(app: &AppHandle) -> String {
    app.package_info().version.to_string()
}

fn update_mode(app: &AppHandle) -> UpdateMode {
    let core = app.state::<crate::Core>();
    let settings = core.settings.read().unwrap_or_else(|e| e.into_inner());
    settings.update_mode
}

/// Au lancement, l'orchestrateur n'a pas encore lu le client : on le demande
/// directement. Client fermé : pas de partie ; client lent ou muet : on attend.
async fn game_running() -> bool {
    ensure_crypto_provider();
    client_may_be_in_game(discover_credentials(), |creds| async move {
        let client = LcuClient::new(&creds);
        let phase = client.get::<String>(hpl_lcu::gameflow::PHASE_PATH).await;
        phase.ok()
    })
    .await
}

fn set_found(app: &AppHandle, info: Option<UpdateInfo>) {
    let updates = app.state::<Updates>();
    *updates.found.lock().unwrap_or_else(|e| e.into_inner()) = info.clone();
    if let Some(info) = &info {
        let _ = app.emit(UPDATE_EVENT, info);
    }
}

fn found(app: &AppHandle) -> Option<UpdateInfo> {
    let updates = app.state::<Updates>();
    let found = updates.found.lock().unwrap_or_else(|e| e.into_inner());
    found.clone()
}

/// Partie en cours : ni installation ni redémarrage.
async fn in_game(app: &AppHandle) -> bool {
    let phase = app.state::<crate::Core>().state.borrow().phase.clone();
    install_blocked(&phase, false) || install_blocked(&phase, game_running().await)
}

/// Commande : cherche une mise à jour. Si elle existe, prévient aussi l'UI.
#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    match fetch(&app, None).await {
        Ok(update) => {
            let info = update.as_ref().map(UpdateInfo::from);
            set_found(&app, info.clone());
            Ok(info)
        }
        Err(e) => {
            tracing::warn!("recherche de mise à jour : {e}");
            Err(user_message(&e, language(&app)))
        }
    }
}

/// Commande : la version déjà trouvée, pour un écran qui n'écoutait pas encore.
#[tauri::command]
pub fn get_update_status(app: AppHandle) -> Option<UpdateInfo> {
    found(&app)
}

/// Commande : installe puis relance HPL, à la demande de l'utilisateur.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    let language = language(&app);
    let fail = |e: tauri_plugin_updater::Error| {
        tracing::warn!("installation de la mise à jour : {e}");
        user_message(&e, language)
    };
    let busy_message = || language.text(NativeText::UpdateInGame).to_string();
    if in_game(&app).await {
        return Err(busy_message());
    }
    let update = fetch(&app, None)
        .await
        .map_err(fail)?
        .ok_or_else(|| language.text(NativeText::UpdateCurrent).to_string())?;
    let package = match store(&app).pending_bytes(&update.version) {
        Some(bytes) => bytes,
        None => update.download(|_, _| {}, || {}).await.map_err(fail)?,
    };
    // Le téléchargement a pu durer jusqu'à la partie suivante : la version
    // reste gardée pour après.
    if in_game(&app).await {
        if let Err(e) = store(&app).save_pending(&update.version, &package) {
            tracing::warn!("mise à jour non gardée : {e}");
        }
        return Err(busy_message());
    }
    install(&app, update, &package, true, true, false).map_err(fail)?;
    app.restart()
}

/// Lance l'installateur. Sous Windows, le processus s'arrête ici en cas de
/// succès ; `restart` : l'installateur rouvre HPL, fenêtre visible si `show`.
fn install(
    app: &AppHandle,
    update: Update,
    package: &[u8],
    restart: bool,
    show: bool,
    unattended: bool,
) -> Result<(), tauri_plugin_updater::Error> {
    // Témoin pour réafficher la fenêtre après la relance (voir SHOW_MARKER).
    let marker_dir = app.path().app_config_dir().ok();
    if let (true, Some(dir)) = (restart && show, &marker_dir) {
        if let Err(e) = write_show_marker(dir) {
            tracing::warn!("témoin de mise à jour : {e}");
        }
    }
    // Sans cette trace, une installation ratée reviendrait à chaque lancement.
    if let Err(e) = store(app).mark_attempt(&update.version) {
        tracing::warn!("trace d'installation : {e}");
        if unattended {
            return Err(e.into());
        }
    }
    tracing::info!("installation de la version {}", update.version);
    let done = update.restart_after_install(restart).install(package);
    if done.is_err() {
        if let Some(dir) = &marker_dir {
            take_show_marker(dir);
        }
    }
    done
}

/// Installe sans rien demander la version déjà téléchargée, s'il y en a une
/// (mode automatique, hors partie). Rend la main si rien n'a été installé.
async fn apply_pending(app: &AppHandle, restart: bool) {
    let store = store(app);
    let Some(version) = store.auto_install(update_mode(app), &current(app), false) else {
        return;
    };
    let in_game = busy(&app.state::<crate::Core>().state.borrow().phase);
    if in_game || game_running().await {
        return;
    }
    // Le plugin vérifie la signature avec celle de la Release : il faut la relire.
    let update = match fetch(app, Some(APPLY_TIMEOUT)).await {
        Ok(Some(update)) if update.version == version => update,
        Ok(_) => return,
        Err(e) => {
            tracing::info!("mise à jour remise à plus tard : {e}");
            return;
        }
    };
    let Some(package) = store.pending_bytes(&version) else {
        return;
    };
    let show = show_on_startup(std::env::args(), crate::AUTOSTART_ARG, false);
    if let Err(e) = install(app, update, &package, restart, show, true) {
        tracing::warn!("installation de la mise à jour : {e}");
    } else if restart {
        app.restart()
    }
}

/// Au démarrage : installe ce qui est déjà téléchargé, sinon rend la main tout
/// de suite. `true` s'il y a quelque chose à tenter (à attendre avant d'ouvrir).
pub fn has_pending(app: &AppHandle) -> bool {
    let store = store(app);
    store.settle(&current(app));
    store
        .auto_install(update_mode(app), &current(app), false)
        .is_some()
}

pub async fn apply_at_launch(app: &AppHandle) {
    apply_pending(app, true).await;
}

/// Quitte HPL, en installant au passage la version téléchargée, sans le relancer.
pub fn quit(app: &AppHandle) {
    let app = app.clone();
    if let Some(window) = app.get_webview_window(crate::MAIN_WINDOW) {
        let _ = window.hide();
    }
    tauri::async_runtime::spawn(async move {
        // L'installateur arrête le processus sans passer par `RunEvent::Exit`.
        crate::recording::shutdown(&app);
        apply_pending(&app, false).await;
        app.exit(0);
    });
}

/// Une notification par version, puis téléchargement en mode automatique.
async fn handle_found(app: &AppHandle, info: &UpdateInfo) {
    let store = store(app);
    let notifications = {
        let core = app.state::<crate::Core>();
        let settings = core.settings.read().unwrap_or_else(|e| e.into_inner());
        settings.notifications
    };
    if notifications && store.first_notice(&info.version) {
        let body = format!(
            "{} ({})",
            language(app).text(NativeText::UpdateFound),
            info.version
        );
        if let Err(e) = app.notification().builder().title("HPL").body(body).show() {
            tracing::warn!("notification impossible : {e}");
        }
    }
    if update_mode(app) != UpdateMode::Auto || !store.should_download(&info.version, &current(app))
    {
        return;
    }
    match download(app, &info.version).await {
        Ok(Some(package)) => {
            if let Err(e) = store.save_pending(&info.version, &package) {
                tracing::warn!("mise à jour non gardée : {e}");
            }
        }
        Ok(None) => {}
        Err(e) => tracing::warn!("téléchargement de la mise à jour : {e}"),
    }
}

/// Télécharge la version annoncée, si la Release est toujours celle-là.
async fn download(
    app: &AppHandle,
    version: &str,
) -> Result<Option<Vec<u8>>, tauri_plugin_updater::Error> {
    match fetch(app, None).await? {
        Some(update) if update.version == version => {
            update.download(|_, _| {}, || {}).await.map(Some)
        }
        _ => Ok(None),
    }
}

/// Tâche de fond : recherche après un court délai, puis toutes les 30 minutes et
/// au retour sur la fenêtre. Rien pendant une partie. Les erreurs sont
/// seulement journalisées.
pub async fn run_periodic(app: AppHandle) {
    tokio::time::sleep(FIRST_CHECK_DELAY).await;
    let started = Instant::now();
    let state = app.state::<crate::Core>().state.clone();
    let mut last = None;
    let mut focus = false;
    loop {
        let in_game = busy(&state.borrow().phase);
        if !in_game {
            let now = started.elapsed().as_millis() as u64;
            if check_due(last, now, focus) {
                last = Some(now);
                let _ = check_update(app.clone()).await;
                // Après une recherche seulement : un échec attend la suivante.
                if let Some(info) = found(&app) {
                    handle_found(&app, &info).await;
                }
            }
        }
        let updates = app.state::<Updates>();
        focus = tokio::select! {
            _ = tokio::time::sleep(TICK) => false,
            _ = updates.focus.notified() => true,
        };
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
