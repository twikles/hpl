// Pas de console Windows en release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! HPL : coque Tauri. Relie le cœur `hpl-lcu` (connexion au client League,
//! orchestrateur) à l'interface React, avec icône de zone de notification,
//! lancement au démarrage et instance unique.

mod settings;
mod updater;

use futures_util::future::BoxFuture;
use hpl_lcu::{
    discover_credentials, ensure_crypto_provider, fetch_current_riot_id, resolve_my_riot_id,
    spawn_connection, spawn_orchestrator, Command, Discover, ImporterFactory, LcuClient,
    LcuCredentials, LcuImporter, LcuRank, ProfileClient, StaticData, StatsClient,
};
use hpl_shared::{
    AppState, Catalog, HistoryPage, LcuState, LpHistory, MyRiotId, PlayerProfile, ProfileErrorKind,
    RiotId, Role, Settings, TierRange, HISTORY_PAGE_DEFAULT, HISTORY_PAGE_MAX,
};
use serde::Serialize;
use settings::SettingsError;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use std::time::Duration;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tokio::sync::{mpsc, watch};
use tokio_util::sync::CancellationToken;

/// Évènement porteur de l'[`AppState`] (écouté par `app/ui/src/bridge.ts`).
const STATE_EVENT: &str = "hpl://state";
const MAIN_WINDOW: &str = "main";
/// Argument passé par le lancement automatique : la fenêtre reste cachée.
const AUTOSTART_ARG: &str = "--autostart";
/// Intervalle de recherche du client League.
const DISCOVER_POLL: Duration = Duration::from_secs(3);
/// Durée max d'une tentative de chargement de Data Dragon.
const STATIC_DATA_TIMEOUT: Duration = Duration::from_secs(20);

/// État partagé par les commandes.
struct Core {
    settings: Arc<RwLock<Settings>>,
    config_dir: PathBuf,
    commands: mpsc::Sender<Command>,
    state: watch::Receiver<AppState>,
    /// Data Dragon, rempli en tâche de fond (vide en attendant).
    static_data: watch::Receiver<Arc<StaticData>>,
    profiles: ProfileClient,
}

#[derive(thiserror::Error, Debug)]
enum CommandError {
    #[error("le cœur HPL est arrêté")]
    CoreStopped,
    #[error(transparent)]
    Settings(#[from] SettingsError),
}

impl Serialize for CommandError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

#[tauri::command]
fn get_state(core: State<'_, Core>) -> AppState {
    core.state.borrow().clone()
}

#[tauri::command]
async fn import_now(core: State<'_, Core>) -> Result<(), CommandError> {
    send(&core, Command::ImportNow).await
}

#[tauri::command]
async fn set_role(core: State<'_, Core>, role: Role) -> Result<(), CommandError> {
    send(&core, Command::SetRole(role)).await
}

#[tauri::command]
fn get_settings(core: State<'_, Core>) -> Settings {
    core.settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

/// Les stats affichées doivent être redemandées : l'adresse, la clé (une
/// erreur due à une mauvaise adresse ou clé disparaît sans attendre) ou le
/// rang des stats a changé.
fn needs_refresh(old: &Settings, new: &Settings) -> bool {
    old.server_url != new.server_url
        || old.access_key != new.access_key
        || old.stats_bracket != new.stats_bracket
}

/// Normalise l'adresse du serveur, enregistre sur disque, puis applique tout
/// de suite (client de stats et orchestrateur lisent le même `Arc`),
/// relance-au-démarrage compris, et redemande les stats si besoin
/// ([`needs_refresh`]). Si l'écriture échoue, rien ne change et l'erreur
/// remonte à l'UI.
#[tauri::command]
async fn set_settings(
    app: AppHandle,
    core: State<'_, Core>,
    settings: Settings,
) -> Result<(), CommandError> {
    let settings = settings::normalize(settings);
    settings::save(&core.config_dir, &settings)?;
    let launch = settings.launch_at_startup;
    let refresh = {
        let mut current = core.settings.write().unwrap_or_else(|e| e.into_inner());
        let refresh = needs_refresh(&current, &settings);
        *current = settings;
        refresh
    };
    apply_autostart(&app, launch);
    if refresh {
        send(&core, Command::Refresh).await?;
    }
    Ok(())
}

/// Riot ID du joueur : celui du client League s'il est ouvert, sinon le
/// réglage « Mon Riot ID ». `None` si aucun des deux n'est connu.
#[tauri::command]
async fn get_my_riot_id(core: State<'_, Core>) -> Result<Option<MyRiotId>, ()> {
    let from_client = match discover_credentials().await {
        Some(creds) => fetch_current_riot_id(&LcuClient::new(&creds)).await,
        None => None,
    };
    let setting = core
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .my_riot_id
        .clone();
    Ok(resolve_my_riot_id(from_client, &setting))
}

/// Noms et images de tout le jeu (vide tant que Data Dragon n'est pas chargé).
#[tauri::command]
fn get_catalog(core: State<'_, Core>) -> Catalog {
    core.static_data.borrow().catalog()
}

#[tauri::command]
async fn get_profile(
    core: State<'_, Core>,
    game_name: String,
    tag_line: String,
) -> Result<PlayerProfile, ProfileErrorKind> {
    let id =
        RiotId::parse(&format!("{game_name}#{tag_line}")).ok_or(ProfileErrorKind::InvalidRiotId)?;
    core.profiles.profile(&id).await
}

#[tauri::command]
async fn get_history(
    core: State<'_, Core>,
    puuid: String,
    start: u32,
    count: Option<u32>,
) -> Result<HistoryPage, ProfileErrorKind> {
    let count = count
        .unwrap_or(HISTORY_PAGE_DEFAULT)
        .clamp(1, HISTORY_PAGE_MAX);
    core.profiles.history(&puuid, start, count).await
}

#[tauri::command]
async fn get_lp(core: State<'_, Core>, puuid: String) -> Result<LpHistory, ProfileErrorKind> {
    core.profiles.lp(&puuid).await
}

async fn send(core: &Core, command: Command) -> Result<(), CommandError> {
    core.commands
        .send(command)
        .await
        .map_err(|_| CommandError::CoreStopped)
}

fn initial_state(bracket: TierRange) -> AppState {
    AppState {
        lcu: LcuState::Disconnected,
        selection: None,
        role: None,
        stats: None,
        stats_error: None,
        loading: false,
        last_import: None,
        labels: None,
        patch: None,
        bracket: bracket.min,
        bracket_max: bracket.max,
    }
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(MAIN_WINDOW) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Aligne l'inscription au démarrage de Windows sur le réglage. Ignoré en
/// build de debug pour ne pas inscrire un binaire de développement.
fn apply_autostart(app: &AppHandle, enabled: bool) {
    if cfg!(debug_assertions) {
        return;
    }
    let launcher = app.autolaunch();
    let result = match (enabled, launcher.is_enabled()) {
        (true, Ok(false)) | (true, Err(_)) => launcher.enable(),
        (false, Ok(true)) | (false, Err(_)) => launcher.disable(),
        _ => Ok(()),
    };
    if let Err(e) = result {
        tracing::warn!("lancement au démarrage : {e}");
    }
}

/// Délais entre deux tentatives de chargement de Data Dragon ; le dernier se
/// répète jusqu'au succès.
const STATIC_DATA_RETRY: [Duration; 4] = [
    Duration::from_secs(5),
    Duration::from_secs(15),
    Duration::from_secs(60),
    Duration::from_secs(300),
];

/// Charge Data Dragon en tâche de fond, avec réessais (au démarrage de
/// Windows le réseau n'est souvent pas encore prêt). En attendant,
/// l'orchestrateur tourne avec `StaticData::default()` (ids à la place des
/// noms) et recalcule les noms dès que `data` reçoit les vraies données.
async fn load_static_data(data: watch::Sender<Arc<StaticData>>) {
    let mut attempt = 0;
    loop {
        let error = match tokio::time::timeout(STATIC_DATA_TIMEOUT, StaticData::load(None)).await {
            Ok(Ok(loaded)) => {
                tracing::info!("Data Dragon {} chargé", loaded.version);
                let _ = data.send(Arc::new(loaded));
                return;
            }
            Ok(Err(e)) => e.to_string(),
            Err(_) => "délai dépassé".to_string(),
        };
        let delay = STATIC_DATA_RETRY[attempt.min(STATIC_DATA_RETRY.len() - 1)];
        attempt += 1;
        tracing::warn!("Data Dragon indisponible ({error}), nouvel essai dans {delay:?}");
        tokio::select! {
            _ = data.closed() => return,
            _ = tokio::time::sleep(delay) => {}
        }
    }
}

/// Démarre la connexion LCU et l'orchestrateur, puis relaie chaque état vers
/// `state` (lu par `get_state`) et vers l'UI (`hpl://state`).
async fn run_core(
    app: AppHandle,
    settings: Arc<RwLock<Settings>>,
    commands: mpsc::Receiver<Command>,
    state: watch::Sender<AppState>,
    data_tx: watch::Sender<Arc<StaticData>>,
) {
    ensure_crypto_provider();
    // La connexion au client démarre tout de suite ; Data Dragon arrive après.
    let data = data_tx.subscribe();
    tokio::spawn(load_static_data(data_tx));
    let discover: Discover = Arc::new(|| -> BoxFuture<'static, Option<LcuCredentials>> {
        Box::pin(discover_credentials())
    });
    let events = spawn_connection(discover, DISCOVER_POLL, CancellationToken::new());
    let stats = Arc::new(StatsClient::new(settings.clone()));
    let importer_for: ImporterFactory<LcuImporter> = Arc::new(LcuImporter);
    let mut rx = spawn_orchestrator(
        events,
        commands,
        stats,
        importer_for,
        Arc::new(LcuRank),
        data,
        settings,
    );
    loop {
        let current = rx.borrow_and_update().clone();
        if let Err(e) = app.emit(STATE_EVENT, &current) {
            tracing::warn!("émission de {STATE_EVENT} impossible : {e}");
        }
        state.send_replace(current);
        if rx.changed().await.is_err() {
            tracing::error!("orchestrateur arrêté");
            return;
        }
    }
}

fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Ouvrir HPL", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quitter", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("HPL")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_main(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// Nombre de fichiers de journal quotidiens conservés.
const LOG_FILES_KEPT: usize = 7;

/// Fichier de journal tournant chaque jour : `hpl.AAAA-MM-JJ.log`.
fn log_file(
    dir: &std::path::Path,
) -> Result<tracing_appender::rolling::RollingFileAppender, tracing_appender::rolling::InitError> {
    tracing_appender::rolling::Builder::new()
        .rotation(tracing_appender::rolling::Rotation::DAILY)
        .filename_prefix("hpl")
        .filename_suffix("log")
        .max_log_files(LOG_FILES_KEPT)
        .build(dir)
}

/// Journaux : sortie standard (développement) et, comme une build release n'a
/// pas de console, un fichier par jour `hpl.AAAA-MM-JJ.log` dans `log_dir`
/// (les 7 derniers sont gardés). Si le dossier est inutilisable, seule la
/// sortie standard reste.
fn init_logging(log_dir: Option<PathBuf>) {
    use tracing_subscriber::layer::SubscriberExt;
    use tracing_subscriber::util::SubscriberInitExt;
    let filter = tracing_subscriber::EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info"));
    let file = log_dir.and_then(|dir| {
        log_file(&dir)
            .map_err(|e| eprintln!("journal dans {} impossible : {e}", dir.display()))
            .ok()
    });
    let file_layer = file.map(|w| {
        tracing_subscriber::fmt::layer()
            .with_ansi(false)
            .with_writer(w)
    });
    let _ = tracing_subscriber::registry()
        .with(filter)
        .with(tracing_subscriber::fmt::layer())
        .with(file_layer)
        .try_init();
}

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    init_logging(app.path().app_log_dir().ok());
    // Version de tauri.conf.json : celle que compare l'updater.
    tracing::info!("HPL {} démarre", app.package_info().version);
    let config_dir = app.path().app_config_dir()?;
    let after_update = updater::take_show_marker(&config_dir);
    let loaded = settings::load(&config_dir);
    apply_autostart(app.handle(), loaded.launch_at_startup);
    // Auto avant de connaître le rang du joueur : tous les rangs.
    let bracket = TierRange::resolve(loaded.stats_bracket, None);
    let settings = Arc::new(RwLock::new(loaded));

    let (command_tx, command_rx) = mpsc::channel(16);
    let (state_tx, state_rx) = watch::channel(initial_state(bracket));
    let (data_tx, data_rx) = watch::channel(Arc::new(StaticData::default()));
    app.manage(Core {
        settings: settings.clone(),
        config_dir,
        commands: command_tx,
        state: state_rx,
        static_data: data_rx,
        profiles: ProfileClient::new(settings.clone()),
    });
    tauri::async_runtime::spawn(run_core(
        app.handle().clone(),
        settings,
        command_rx,
        state_tx,
        data_tx,
    ));

    tauri::async_runtime::spawn(updater::run_periodic(app.handle().clone()));

    setup_tray(app)?;
    if updater::show_on_startup(std::env::args(), AUTOSTART_ARG, after_update) {
        show_main(app.handle());
    }
    Ok(())
}

fn main() {
    // Les journaux démarrent dans `setup`, qui connaît le dossier de l'app.
    tauri::Builder::default()
        // Doit être enregistré en premier : une seconde instance réveille la première.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app)
        }))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![AUTOSTART_ARG]),
        ))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(setup)
        .on_window_event(|window, event| {
            // Fermer la fenêtre la cache : HPL reste dans la zone de notification.
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_state,
            import_now,
            set_role,
            get_settings,
            set_settings,
            get_my_riot_id,
            get_catalog,
            get_profile,
            get_history,
            get_lp,
            updater::check_update,
            updater::install_update
        ])
        .run(tauri::generate_context!())
        .expect("erreur au lancement de HPL");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn refresh_when_server_key_or_bracket_changes() {
        let old = Settings::default();
        assert!(!needs_refresh(&old, &old.clone()));
        let other = |f: fn(&mut Settings)| {
            let mut s = old.clone();
            f(&mut s);
            s
        };
        assert!(needs_refresh(
            &old,
            &other(|s| s.server_url = "http://nas".into())
        ));
        assert!(needs_refresh(&old, &other(|s| s.access_key = "k".into())));
        assert!(needs_refresh(
            &old,
            &other(|s| s.stats_bracket = Some(hpl_shared::Bracket::Gold))
        ));
        assert!(!needs_refresh(&old, &other(|s| s.auto_import = false)));
    }

    #[test]
    fn log_file_is_created_in_the_log_dir() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("logs");
        let mut w = log_file(&dir).unwrap();
        w.write_all(b"bonjour\n").unwrap();
        w.flush().unwrap();
        let names: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names.len(), 1, "{names:?}");
        assert!(names[0].starts_with("hpl.") && names[0].ends_with(".log"));
    }
}
