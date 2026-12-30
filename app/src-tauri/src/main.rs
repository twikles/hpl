// Pas de console Windows en release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! HPL : coque Tauri. Relie le cœur `hpl-lcu` (connexion au client League,
//! orchestrateur) à l'interface React, avec icône de zone de notification,
//! lancement au démarrage et instance unique.

mod collection;
mod commands;
mod focus;
mod friends;
mod legal;
mod notes;
mod notify;
mod overlay;
mod recording;
mod settings;
mod tray;
mod updater;

use futures_util::future::BoxFuture;
use hpl_lcu::{
    discover_credentials, ensure_crypto_provider, spawn_connection, spawn_orchestrator,
    CollectionStore, Command, Discover, FriendStore, ImporterFactory, LcuCredentials, LcuImporter,
    LcuRank, MetaClient, NoteStore, ProfileClient, StaticData, StatsClient,
};
use hpl_shared::{AppState, GameflowPhase, Language, LcuState, Settings, TierRange};
use serde::Serialize;
use settings::SettingsError;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tokio::sync::{mpsc, watch};
use tokio_util::sync::CancellationToken;

/// Évènement porteur de l'[`AppState`] (écouté par `app/ui/src/bridge/core.ts`).
const STATE_EVENT: &str = "hpl://state";
const MAIN_WINDOW: &str = "main";
/// Argument passé par le lancement automatique : la fenêtre reste cachée.
const AUTOSTART_ARG: &str = "--autostart";
/// Intervalle de recherche du client League.
const DISCOVER_POLL: Duration = Duration::from_secs(3);
/// Durée max d'une tentative de chargement de Data Dragon.
const STATIC_DATA_TIMEOUT: Duration = Duration::from_secs(20);

/// État partagé par les commandes.
pub struct Core {
    pub(crate) settings: Arc<RwLock<Settings>>,
    pub(crate) config_dir: PathBuf,
    pub(crate) commands: mpsc::Sender<Command>,
    pub(crate) state: watch::Receiver<AppState>,
    /// Data Dragon, rempli en tâche de fond (vide en attendant).
    pub(crate) static_data: watch::Receiver<Arc<StaticData>>,
    pub(crate) profiles: ProfileClient,
    pub(crate) meta: MetaClient,
    /// La partie qui tourne sur ce PC.
    pub(crate) running: Option<hpl_lcu::LiveGameClient>,
}

#[derive(thiserror::Error, Debug)]
pub enum CommandError {
    #[error("le cœur HPL est arrêté")]
    CoreStopped,
    #[error(transparent)]
    Settings(#[from] SettingsError),
    #[error("fichiers locaux inaccessibles : {0}")]
    Files(#[from] std::io::Error),
    #[error("dossier introuvable : {0}")]
    Path(#[from] tauri::Error),
}

impl Serialize for CommandError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

pub(crate) async fn send(core: &Core, command: Command) -> Result<(), CommandError> {
    core.commands
        .send(command)
        .await
        .map_err(|_| CommandError::CoreStopped)
}

fn initial_state(bracket: TierRange) -> AppState {
    AppState {
        lcu: LcuState::Disconnected,
        phase: GameflowPhase::Idle,
        queue_id: None,
        selection: None,
        role: None,
        opponent: None,
        stats: None,
        stats_error: None,
        loading: false,
        last_import: None,
        labels: None,
        patch: None,
        bracket: bracket.min,
        bracket_max: bracket.max,
        stats_cached: false,
        draft: None,
        build_choice: Default::default(),
        off_rift: None,
        imported_build: None,
        lanes: Default::default(),
    }
}

/// Évènement : la fenêtre principale devient visible ou cesse de l'être.
const VISIBLE_EVENT: &str = "hpl://visible";

/// Affichée : ni cachée ni réduite. Dans le doute, non (rien à sonder).
fn shown(visible: tauri::Result<bool>, minimized: tauri::Result<bool>) -> bool {
    visible.unwrap_or(false) && !minimized.unwrap_or(false)
}

/// Pour l'UI qui démarre : la webview ne voit pas la fenêtre cachée par la coque.
#[tauri::command]
fn is_window_visible(app: AppHandle) -> bool {
    app.get_webview_window(MAIN_WINDOW)
        .is_some_and(|w| shown(w.is_visible(), w.is_minimized()))
}

/// Réglage « réduire dans la zone de notification » ; oui tant que le cœur
/// n'est pas prêt.
fn closes_to_tray(app: &AppHandle) -> bool {
    let Some(core) = app.try_state::<Core>() else {
        return true;
    };
    let settings = core.settings.read().unwrap_or_else(|e| e.into_inner());
    settings.close_to_tray
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(MAIN_WINDOW) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        let _ = app.emit(VISIBLE_EVENT, true);
    }
}

/// Aligne l'inscription au démarrage de Windows sur le réglage. Ignoré en
/// build de debug pour ne pas inscrire un binaire de développement.
pub(crate) fn apply_autostart(app: &AppHandle, enabled: bool) {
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
async fn load_static_data(
    data: watch::Sender<Arc<StaticData>>,
    cache: Option<PathBuf>,
    settings: Arc<RwLock<Settings>>,
) {
    let chosen = || settings.read().unwrap_or_else(|e| e.into_inner()).language;
    loop {
        let language = chosen();
        load_static_data_in(&data, cache.as_deref(), language).await;
        // Les noms suivent la langue : rechargés quand elle change.
        while chosen() == language {
            tokio::select! {
                _ = data.closed() => return,
                _ = tokio::time::sleep(LANGUAGE_CHECK) => {}
            }
        }
    }
}

/// Cadence à laquelle un changement de langue est remarqué.
const LANGUAGE_CHECK: Duration = Duration::from_secs(2);

async fn load_static_data_in(
    data: &watch::Sender<Arc<StaticData>>,
    cache: Option<&std::path::Path>,
    language: Language,
) {
    // La liste gardée sert tout de suite ; la version est vérifiée ensuite.
    if let Some(kept) = cache.and_then(|c| StaticData::cached_in(c, language)) {
        let _ = data.send(Arc::new(kept));
    }
    let mut attempt = 0;
    loop {
        let error = match tokio::time::timeout(
            STATIC_DATA_TIMEOUT,
            StaticData::load_in(None, cache, language),
        )
        .await
        {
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
    let cache = app
        .path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("ddragon.json"));
    tokio::spawn(load_static_data(data_tx, cache, settings.clone()));
    let builds = app
        .path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("builds.json"));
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
        builds,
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
    // Aussitôt : une panique pendant le démarrage doit rester au journal.
    commands::report::log_panics();
    // Version de tauri.conf.json : celle que compare l'updater.
    tracing::info!("HPL {} démarre", app.package_info().version);
    let config_dir = app.path().app_config_dir()?;
    let after_update = updater::take_show_marker(&config_dir);
    let loaded = settings::load(&config_dir);
    // Avant les clients du serveur, qui le joignent à chaque demande.
    hpl_lcu::device::init(&config_dir);
    apply_autostart(app.handle(), loaded.launch_at_startup);
    // Auto avant de connaître le rang du joueur : tous les rangs.
    let bracket = TierRange::resolve(loaded.stats_bracket, None);
    let settings = Arc::new(RwLock::new(loaded));

    let (command_tx, command_rx) = mpsc::channel(16);
    let (state_tx, state_rx) = watch::channel(initial_state(bracket));
    let (data_tx, data_rx) = watch::channel(Arc::new(StaticData::default()));
    app.manage(Arc::new(NoteStore::new(config_dir.clone())));
    app.manage(Arc::new(FriendStore::new(config_dir.clone())));
    app.manage(Arc::new(CollectionStore::new(config_dir.clone())));
    app.manage(Core {
        settings: settings.clone(),
        config_dir,
        commands: command_tx,
        state: state_rx,
        static_data: data_rx,
        profiles: ProfileClient::new(settings.clone()),
        meta: MetaClient::new(settings.clone()),
        running: hpl_lcu::LiveGameClient::new()
            .inspect_err(|e| tracing::warn!("partie locale illisible : {e}"))
            .ok(),
    });
    tauri::async_runtime::spawn(run_core(
        app.handle().clone(),
        settings,
        command_rx,
        state_tx,
        data_tx,
    ));

    app.manage(updater::Updates::default());
    tauri::async_runtime::spawn(updater::run_periodic(app.handle().clone()));

    tray::setup(app)?;
    notify::spawn(app.handle().clone());
    focus::spawn(app.handle().clone());
    app.manage(overlay::Latest::default());
    app.manage(overlay::Lock::default());
    app.manage(overlay::LastScreen::default());
    overlay::spawn(app.handle().clone());
    app.manage(recording::Session::default());
    recording::spawn(app.handle().clone());
    commands::recap::spawn(app.handle().clone());
    commands::report::spawn(app.handle().clone());
    let show = updater::show_on_startup(std::env::args(), AUTOSTART_ARG, after_update);
    // Une version déjà téléchargée s'installe avant d'ouvrir la fenêtre.
    if updater::has_pending(app.handle()) {
        let handle = app.handle().clone();
        tauri::async_runtime::spawn(async move {
            updater::apply_at_launch(&handle).await;
            if show {
                show_main(&handle);
            }
        });
    } else if show {
        show_main(app.handle());
    }
    Ok(())
}

/// Variable lue par WebView2 à la création de chaque fenêtre (principale et
/// overlay) : ses arguments s'ajoutent à ceux de l'application.
const WEBVIEW_ARGS: &str = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS";

/// Applique « accélération matérielle » avant la création de toute fenêtre,
/// donc avant que Tauri ne soit là : d'où le dossier calculé ici (celui que
/// Tauri donne sous Windows, `%APPDATA%\<identifiant>`).
fn apply_hardware_acceleration(identifier: &str) {
    let accelerate = std::env::var_os("APPDATA").is_none_or(|dir| {
        hpl_lcu::local_data::hardware_acceleration(&PathBuf::from(dir).join(identifier))
    });
    let existing = std::env::var(WEBVIEW_ARGS).unwrap_or_default();
    let args = hpl_lcu::local_data::webview_arguments(&existing, accelerate);
    if args.is_empty() {
        std::env::remove_var(WEBVIEW_ARGS);
    } else {
        std::env::set_var(WEBVIEW_ARGS, args);
    }
}

fn main() {
    let context = tauri::generate_context!();
    // Avant tout fil et toute fenêtre.
    apply_hardware_acceleration(&context.config().identifier);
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
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(setup)
        .on_window_event(|window, event| match event {
            // L'overlay ne suit pas les règles de la fenêtre principale.
            _ if window.label() != MAIN_WINDOW => {}
            // Fermer la fenêtre la cache (réglage par défaut) ou quitte HPL.
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                if closes_to_tray(window.app_handle()) {
                    let _ = window.hide();
                    let _ = window.emit(VISIBLE_EVENT, false);
                } else {
                    updater::quit(window.app_handle());
                }
            }
            // Réduction et restauration passent par ces évènements.
            WindowEvent::Resized(_) | WindowEvent::Focused(_) => {
                if matches!(event, WindowEvent::Focused(true)) {
                    if let Some(updates) = window.try_state::<updater::Updates>() {
                        updates.focus.notify_one();
                    }
                }
                let visible = shown(window.is_visible(), window.is_minimized());
                let _ = window.emit(VISIBLE_EVENT, visible);
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            is_window_visible,
            overlay::get_overlay,
            recording::get_recording_status,
            recording::list_recordings,
            recording::open_recordings_folder,
            legal::has_legal_pages,
            legal::open_legal,
            overlay::get_overlay_editing,
            overlay::set_overlay_editing,
            overlay::drag_overlay,
            overlay::reset_overlay_position,
            overlay::get_game_fullscreen,
            commands::selection::get_state,
            commands::selection::import_now,
            commands::selection::set_role,
            commands::selection::set_opponent,
            commands::selection::choose_build,
            commands::selection::get_champion_mastery,
            commands::settings::get_settings,
            commands::settings::set_settings,
            commands::settings::import_invite,
            commands::settings::list_accounts,
            commands::settings::add_account,
            commands::settings::remove_account,
            commands::settings::set_active_account,
            commands::settings::export_logs,
            commands::settings::reset_local_data,
            commands::meta::get_device_state,
            commands::meta::get_devices,
            commands::meta::set_device_approval,
            commands::meta::get_home,
            commands::meta::get_tierlist,
            commands::meta::get_live_game,
            commands::meta::set_live_role,
            commands::meta::get_live_players,
            commands::meta::get_live_board,
            commands::meta::get_friend_game,
            friends::list_friends,
            friends::add_friend,
            friends::remove_friend,
            commands::meta::get_leaderboard,
            commands::meta::get_damage_mix,
            commands::meta::get_rotation,
            commands::meta::get_champion_stats,
            commands::meta::get_current_pick,
            commands::meta::get_champion_patches,
            commands::meta::get_champion_matchups,
            commands::meta::get_counters,
            commands::meta::get_champion_averages,
            commands::meta::get_champion_details,
            commands::meta::get_champion_synergies,
            commands::meta::get_champion_souls,
            commands::meta::get_studio,
            commands::meta::get_studio_overview,
            commands::meta::get_champion_players,
            commands::meta::get_otps,
            commands::meta::get_pros,
            commands::meta::get_pro_builds,
            commands::meta::get_champion_kit,
            commands::meta::get_champion_skins,
            commands::meta::get_duo,
            commands::meta::get_duo_pairs,
            commands::meta::get_patch_changes,
            commands::meta::request_season_import,
            commands::meta::cancel_season_import,
            commands::meta::get_season_stats,
            commands::player::get_my_riot_id,
            commands::player::get_catalog,
            commands::player::get_profile,
            commands::player::refresh_profile,
            commands::player::get_player_mastery,
            commands::player::get_history,
            commands::player::get_lp,
            commands::player::get_match_timeline,
            commands::player::get_met_players,
            commands::player::get_match_ranks,
            commands::player::get_early_deaths,
            commands::recap::get_recap,
            commands::report::check_server,
            commands::report::has_last_crash,
            commands::report::send_report,
            commands::report::report_ui_error,
            collection::get_collection,
            notes::get_player_note,
            notes::set_player_note,
            updater::check_update,
            updater::get_update_status,
            updater::install_update
        ])
        .build(context)
        .expect("erreur au lancement de HPL")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                recording::shutdown(app);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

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
