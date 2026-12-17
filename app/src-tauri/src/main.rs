// Pas de console Windows en release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! HPL : coque Tauri. Relie le cœur `hpl-lcu` (connexion au client League,
//! orchestrateur) à l'interface React, avec icône de zone de notification,
//! lancement au démarrage et instance unique.

mod settings;

use futures_util::future::BoxFuture;
use hpl_lcu::{
    discover_credentials, ensure_crypto_provider, spawn_connection, spawn_orchestrator, Command,
    Discover, ImporterFactory, LcuCredentials, LcuImporter, StaticData, StatsClient,
};
use hpl_shared::{AppState, LcuState, Role, Settings};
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
/// Au-delà, l'app démarre sans les noms Data Dragon (ids affichés).
const STATIC_DATA_TIMEOUT: Duration = Duration::from_secs(20);

/// État partagé par les commandes.
struct Core {
    settings: Arc<RwLock<Settings>>,
    config_dir: PathBuf,
    commands: mpsc::Sender<Command>,
    state: watch::Receiver<AppState>,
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

/// Applique tout de suite (client de stats et orchestrateur lisent le même
/// `Arc`), relance-au-démarrage compris, puis enregistre sur disque.
#[tauri::command]
fn set_settings(
    app: AppHandle,
    core: State<'_, Core>,
    settings: Settings,
) -> Result<(), CommandError> {
    let launch = settings.launch_at_startup;
    *core.settings.write().unwrap_or_else(|e| e.into_inner()) = settings.clone();
    apply_autostart(&app, launch);
    settings::save(&core.config_dir, &settings)?;
    Ok(())
}

async fn send(core: &Core, command: Command) -> Result<(), CommandError> {
    core.commands
        .send(command)
        .await
        .map_err(|_| CommandError::CoreStopped)
}

fn initial_state() -> AppState {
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

/// Charge Data Dragon ; en cas d'échec l'app marche quand même (noms
/// remplacés par les ids) et réessaie au prochain lancement.
async fn load_static_data() -> StaticData {
    match tokio::time::timeout(STATIC_DATA_TIMEOUT, StaticData::load(None)).await {
        Ok(Ok(data)) => data,
        Ok(Err(e)) => {
            tracing::warn!("Data Dragon indisponible : {e}");
            StaticData::default()
        }
        Err(_) => {
            tracing::warn!("Data Dragon : délai dépassé");
            StaticData::default()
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
) {
    ensure_crypto_provider();
    let data = Arc::new(load_static_data().await);
    let discover: Discover = Arc::new(|| -> BoxFuture<'static, Option<LcuCredentials>> {
        Box::pin(discover_credentials())
    });
    let events = spawn_connection(discover, DISCOVER_POLL, CancellationToken::new());
    let stats = Arc::new(StatsClient::new(settings.clone()));
    let importer_for: ImporterFactory<LcuImporter> = Arc::new(LcuImporter);
    let mut rx = spawn_orchestrator(events, commands, stats, importer_for, data, settings);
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

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let config_dir = app.path().app_config_dir()?;
    let loaded = settings::load(&config_dir);
    apply_autostart(app.handle(), loaded.launch_at_startup);
    let settings = Arc::new(RwLock::new(loaded));

    let (command_tx, command_rx) = mpsc::channel(16);
    let (state_tx, state_rx) = watch::channel(initial_state());
    app.manage(Core {
        settings: settings.clone(),
        config_dir,
        commands: command_tx,
        state: state_rx,
    });
    tauri::async_runtime::spawn(run_core(
        app.handle().clone(),
        settings,
        command_rx,
        state_tx,
    ));

    setup_tray(app)?;
    if !std::env::args().any(|a| a == AUTOSTART_ARG) {
        show_main(app.handle());
    }
    Ok(())
}

fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    tauri::Builder::default()
        // Doit être enregistré en premier : une seconde instance réveille la première.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app)
        }))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![AUTOSTART_ARG]),
        ))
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
            set_settings
        ])
        .run(tauri::generate_context!())
        .expect("erreur au lancement de HPL");
}
