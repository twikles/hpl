//! Overlay en jeu : une petite fenêtre au premier plan, qui laisse passer les
//! clics, visible seulement pendant une partie et si le réglage est activé.
//! Rien n'est injecté dans le jeu : en plein écran exclusif elle reste derrière.
//!
//! Le déplacement se fait hors partie, dans une fenêtre à part : celle de la
//! partie n'est jamais cliquable.

use crate::{settings, CommandError, Core};
use hpl_lcu::overlay_layout::{
    exclusive_fullscreen, game_running, panel_area, scale_percent, snapped, with_details, Area,
};
use hpl_lcu::{
    add_details, gold_matchups, imported_for, overlay_state, wanted as overlay_wanted, BuildMemo,
    LiveGameClient, Misses, StatsClient, StatsSource,
};
use hpl_shared::{GameflowPhase, OverlayPosition, OverlayState, Role, TierRange};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

const WINDOW: &str = "overlay";
const EVENT: &str = "hpl://overlay";
const POLL: Duration = Duration::from_secs(5);
/// Fenêtre du mode déplacement, et l'évènement qui dit s'il est actif.
const EDIT_WINDOW: &str = "overlay-edit";
const EDIT_EVENT: &str = "hpl://overlay-editing";

/// Dernier contenu, pour la fenêtre qui vient de s'ouvrir.
#[derive(Default)]
pub struct Latest(Mutex<Option<OverlayState>>);

/// Alt+B, held while the game's overlay window exists.
#[derive(Default)]
pub struct Lock {
    unlocked: AtomicBool,
    keys: Mutex<Option<hpl_record::Hotkeys>>,
}

/// Alt+B: the panel takes the mouse to be moved, or lets clicks through again
/// (its new place is then kept).
fn toggle_lock(app: &AppHandle) {
    let Some(window) = app.get_webview_window(WINDOW) else {
        return;
    };
    let lock = app.state::<Lock>();
    let unlocked = !lock.unlocked.load(Ordering::SeqCst);
    if let Err(e) = window.set_ignore_cursor_events(!unlocked) {
        tracing::warn!("verrouillage de l'overlay : {e}");
        return;
    }
    lock.unlocked.store(unlocked, Ordering::SeqCst);
    if !unlocked {
        if let Err(e) = keep_position(app, &window) {
            tracing::warn!("position de l'overlay non enregistrée : {e}");
        }
    }
    let view = {
        let latest = app.state::<Latest>();
        let mut latest = latest.0.lock().unwrap_or_else(|e| e.into_inner());
        latest.as_mut().map(|view| {
            view.unlocked = unlocked;
            view.clone()
        })
    };
    if let Some(view) = view {
        if let Err(e) = app.emit_to(WINDOW, EVENT, &view) {
            tracing::warn!("émission de {EVENT} impossible : {e}");
        }
    }
}

#[tauri::command]
pub fn get_overlay(latest: tauri::State<'_, Latest>) -> Option<OverlayState> {
    latest.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

fn screen_size(app: &AppHandle) -> tauri::Result<(f64, f64)> {
    Ok(app.primary_monitor()?.map_or((1920.0, 1080.0), |m| {
        let size = m.size().to_logical::<f64>(m.scale_factor());
        (size.width, size.height)
    }))
}

/// Position et taille voulues par les réglages, dans l'écran principal.
fn wanted(app: &AppHandle) -> tauri::Result<(Area, f64)> {
    let screen = screen_size(app)?;
    let core = app.state::<Core>();
    let s = core.settings.read().unwrap_or_else(|e| e.into_inner());
    let mut area = panel_area(screen, s.overlay_position, s.overlay_scale);
    if s.overlay_details {
        area = with_details(area, screen);
    }
    Ok((area, f64::from(scale_percent(s.overlay_scale)) / 100.0))
}

fn place(window: &WebviewWindow, area: Area, zoom: f64) -> tauri::Result<()> {
    window.set_size(LogicalSize::new(area.width, area.height))?;
    window.set_position(LogicalPosition::new(area.x, area.y))?;
    window.set_zoom(zoom)
}

/// Une fenêtre transparente au premier plan ; `editing` la rend cliquable.
fn build(app: &AppHandle, label: &str, kind: &str, editing: bool) -> tauri::Result<WebviewWindow> {
    let (area, zoom) = wanted(app)?;
    let window = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .initialization_script(format!("window.__HPL_OVERLAY__ = '{kind}';"))
        .title("HPL overlay")
        .inner_size(area.width, area.height)
        .position(area.x, area.y)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .focusable(editing)
        .resizable(false)
        .build()?;
    window.set_zoom(zoom)?;
    Ok(window)
}

/// Ouvre la fenêtre de la partie, ou la replace (un réglage a pu changer).
fn open(app: &AppHandle) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window(WINDOW) {
        // Being moved by hand: not put back under the player's mouse.
        if app.state::<Lock>().unlocked.load(Ordering::SeqCst) {
            return Ok(());
        }
        let (area, zoom) = wanted(app)?;
        return place(&window, area, zoom);
    }
    let window = build(app, WINDOW, "panel", false)?;
    // Sans clics traversants, la fenêtre avalerait ceux du jeu : on la ferme.
    if let Err(e) = window.set_ignore_cursor_events(true) {
        let _ = window.destroy();
        return Err(e);
    }
    let handle = app.clone();
    let keys =
        hpl_record::Hotkeys::register(hpl_record::OVERLAY_LOCK, move |_| toggle_lock(&handle));
    *app.state::<Lock>()
        .keys
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = keys;
    Ok(())
}

fn store_position(core: &Core, position: Option<OverlayPosition>) -> Result<(), CommandError> {
    let mut current = core.settings.write().unwrap_or_else(|e| e.into_inner());
    let mut next = current.clone();
    next.overlay_position = position;
    settings::save(&core.config_dir, &next)?;
    *current = next;
    Ok(())
}

fn announce(app: &AppHandle, editing: bool) {
    if let Err(e) = app.emit(EDIT_EVENT, editing) {
        tracing::warn!("émission de {EDIT_EVENT} impossible : {e}");
    }
}

/// Enregistre la position de la fenêtre de déplacement, calée sur la grille.
fn keep_position(app: &AppHandle, window: &WebviewWindow) -> Result<(), CommandError> {
    let read = || -> tauri::Result<OverlayPosition> {
        let at = window
            .outer_position()?
            .to_logical::<f64>(window.scale_factor()?);
        let scale = app
            .state::<Core>()
            .settings
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .overlay_scale;
        Ok(snapped(at.x, at.y, screen_size(app)?, scale))
    };
    match read() {
        Ok(position) => store_position(&app.state::<Core>(), Some(position)),
        Err(e) => {
            tracing::warn!("position de l'overlay illisible : {e}");
            Ok(())
        }
    }
}

/// Quitte le mode déplacement : position enregistrée, fenêtre fermée.
fn finish_editing(app: &AppHandle) -> Result<(), CommandError> {
    let Some(window) = app.get_webview_window(EDIT_WINDOW) else {
        return Ok(());
    };
    let kept = keep_position(app, &window);
    if let Err(e) = window.destroy() {
        tracing::warn!("fermeture du déplacement de l'overlay : {e}");
    }
    announce(app, false);
    kept
}

fn phase(app: &AppHandle) -> GameflowPhase {
    app.state::<Core>().state.borrow().phase.clone()
}

#[tauri::command]
pub fn get_overlay_editing(app: AppHandle) -> bool {
    app.get_webview_window(EDIT_WINDOW).is_some()
}

/// Active ou quitte le mode déplacement ; rend l'état obtenu (faux pendant
/// une partie). `async` : créer une fenêtre depuis une commande synchrone
/// bloque sous Windows.
#[tauri::command]
pub async fn set_overlay_editing(app: AppHandle, editing: bool) -> Result<bool, CommandError> {
    if !editing || game_running(&phase(&app)) {
        finish_editing(&app)?;
        return Ok(false);
    }
    if app.get_webview_window(EDIT_WINDOW).is_none() {
        match build(&app, EDIT_WINDOW, "edit", true) {
            Ok(window) => {
                // Fermée au clavier : la position est gardée quand même.
                let (handle, closing) = (app.clone(), window.clone());
                window.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { .. } = event {
                        if let Err(e) = keep_position(&handle, &closing) {
                            tracing::warn!("position de l'overlay non enregistrée : {e}");
                        }
                        announce(&handle, false);
                    }
                });
            }
            Err(e) => {
                tracing::warn!("déplacement de l'overlay impossible : {e}");
                return Ok(false);
            }
        }
    }
    announce(&app, true);
    Ok(true)
}

/// Fait suivre la souris à la fenêtre de déplacement, et à elle seule.
#[tauri::command]
pub fn drag_overlay(window: WebviewWindow) {
    let unlocked = window.state::<Lock>().unlocked.load(Ordering::SeqCst);
    if window.label() == EDIT_WINDOW || (window.label() == WINDOW && unlocked) {
        if let Err(e) = window.start_dragging() {
            tracing::warn!("déplacement de l'overlay : {e}");
        }
    }
}

/// Revient au bord droit de l'écran.
#[tauri::command]
pub async fn reset_overlay_position(app: AppHandle) -> Result<(), CommandError> {
    store_position(&app.state::<Core>(), None)?;
    for label in [EDIT_WINDOW, WINDOW] {
        if let Some(window) = app.get_webview_window(label) {
            let moved = wanted(&app).and_then(|(area, zoom)| place(&window, area, zoom));
            if let Err(e) = moved {
                tracing::warn!("replacement de l'overlay : {e}");
            }
        }
    }
    Ok(())
}

/// Le jeu est réglé en plein écran exclusif (lu dans ses réglages par le
/// client) : l'overlay ne peut pas s'afficher. `None` sans client.
#[tauri::command]
pub async fn get_game_fullscreen() -> Option<bool> {
    let creds = hpl_lcu::discover_credentials().await?;
    let settings = hpl_lcu::LcuClient::new(&creds)
        .get::<serde_json::Value>("/lol-game-settings/v1/game-settings")
        .await
        .ok()?;
    exclusive_fullscreen(&settings)
}

/// Une partie qui démarre ferme le mode déplacement.
fn watch_editing(app: AppHandle) {
    let mut state = app.state::<Core>().state.clone();
    tauri::async_runtime::spawn(async move {
        while state.changed().await.is_ok() {
            if game_running(&state.borrow_and_update().phase) {
                if let Err(e) = finish_editing(&app) {
                    tracing::warn!("position de l'overlay non enregistrée : {e}");
                }
            }
        }
    });
}

fn close(app: &AppHandle) {
    let lock = app.state::<Lock>();
    // Déplacé sans avoir été reverrouillé : la nouvelle place est gardée.
    if lock.unlocked.swap(false, Ordering::SeqCst) {
        if let Some(window) = app.get_webview_window(WINDOW) {
            if let Err(e) = keep_position(app, &window) {
                tracing::warn!("position de l'overlay non enregistrée : {e}");
            }
        }
    }
    // Dropped outside the lock: it waits for the shortcut thread.
    let keys = lock.keys.lock().unwrap_or_else(|e| e.into_inner()).take();
    drop(keys);
    if let Some(window) = app.get_webview_window(WINDOW) {
        // `destroy` : pas de `CloseRequested`, réservé à la fenêtre principale.
        if let Err(e) = window.destroy() {
            tracing::warn!("fermeture de l'overlay : {e}");
        }
    }
}

fn role_of(position: &str) -> Option<Role> {
    Role::from_team_position(position)
}

pub fn spawn(app: AppHandle) {
    watch_editing(app.clone());
    tauri::async_runtime::spawn(async move {
        let client = match LiveGameClient::new() {
            Ok(c) => c,
            Err(e) => {
                tracing::error!("overlay indisponible : {e}");
                return;
            }
        };
        let stats_client = StatsClient::new(app.state::<Core>().settings.clone());
        // Build déjà demandé pour ce champion, ce rôle et cette tranche.
        let mut build = BuildMemo::default();
        let mut reads = Misses::default();
        loop {
            tokio::time::sleep(POLL).await;
            let (wanted, bracket) = {
                let core = app.state::<Core>();
                let (build_on, gold_on) = {
                    let s = core.settings.read().unwrap_or_else(|e| e.into_inner());
                    (s.overlay_enabled, s.overlay_gold_enabled)
                };
                let state = core.state.borrow();
                let bracket = TierRange {
                    min: state.bracket,
                    max: state.bracket_max,
                };
                let in_game = state.phase == GameflowPhase::InProgress;
                (overlay_wanted(build_on, gold_on, in_game), bracket)
            };
            // Réglages désactivés ou hors partie : rien n'est lu ni copié.
            let Some(wanted) = wanted else {
                build.clear();
                close(&app);
                continue;
            };
            let Some(game) = client.read().await else {
                if reads.missed() {
                    close(&app);
                }
                continue;
            };
            reads.answered();
            let data = app.state::<Core>().static_data.borrow().clone();
            let champion = data.champion_id_by_key(&game.me.champion_key);
            let role = role_of(&game.me.position);
            // Ce qui a été importé (variante, matchup) passe avant le serveur.
            let imported = champion.and_then(|id| {
                let state = app.state::<Core>().state.borrow().imported_build.clone();
                imported_for(state.as_ref(), id).cloned()
            });
            // Build coupé ou déjà connu : le serveur n'est pas interrogé.
            if !wanted.build || imported.is_some() {
                build.clear();
            } else if let Some(champion) = champion {
                if build.needs(champion, role, bracket) {
                    let answer = stats_client.stats(champion, role, bracket).await;
                    if let Err(e) = &answer {
                        tracing::debug!("overlay, build indisponible : {e}");
                    }
                    build.answer(champion, role, bracket, answer);
                }
            }
            let shown = imported.as_ref().filter(|_| wanted.build).or(build.stats());
            let mut view = overlay_state(&game, &data, shown);
            if wanted.gold {
                view.matchups = gold_matchups(&game, &data);
            }
            if !wanted.build {
                view = OverlayState {
                    champion_name: view.champion_name,
                    matchups: view.matchups,
                    build_hidden: true,
                    ..OverlayState::default()
                };
                // Aucune voie à comparer : pas de cadre vide sur le jeu.
                if view.matchups.is_empty() {
                    close(&app);
                    continue;
                }
            }
            let (details, solid, opacity) = {
                let core = app.state::<Core>();
                let s = core.settings.read().unwrap_or_else(|e| e.into_inner());
                (s.overlay_details, s.overlay_solid, s.overlay_opacity)
            };
            if let (true, true, Some(stats)) = (details, wanted.build, shown) {
                add_details(&mut view, &data, stats);
            }
            (view.solid, view.opacity) = (solid, opacity);
            view.unlocked = app.state::<Lock>().unlocked.load(Ordering::SeqCst);
            *app.state::<Latest>()
                .0
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = Some(view.clone());
            if let Err(e) = open(&app) {
                tracing::warn!("ouverture de l'overlay : {e}");
                continue;
            }
            if let Err(e) = app.emit_to(WINDOW, EVENT, &view) {
                tracing::warn!("émission de {EVENT} impossible : {e}");
            }
        }
    });
}
