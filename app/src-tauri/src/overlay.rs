//! Overlay en jeu : une petite fenêtre au premier plan, qui laisse passer les
//! clics, visible seulement pendant une partie et si le réglage est activé.
//! Rien n'est injecté dans le jeu : en plein écran exclusif elle reste derrière.
//!
//! Le déplacement se fait hors partie, dans une fenêtre à part : celle de la
//! partie n'est jamais cliquable.

use crate::{settings, CommandError, Core};
use hpl_lcu::builds::{usual, BUILDS, EVERY_RANK};
use hpl_lcu::overlay_layout::{
    exclusive_fullscreen, game_running, panel_area, scale_percent, screen_at, Area, Screen,
};
use hpl_lcu::{
    add_icons, add_late_items, imported_for, overlay_state, remember, BuildMemo, LiveGameClient,
    Misses, StatsClient,
};
use hpl_shared::{
    Ability, ChampionDetails, GameflowPhase, OverlayPosition, OverlayState, ProfileErrorKind, Role,
    TierRange,
};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{
    AppHandle, Emitter, Manager, Monitor, PhysicalPosition, PhysicalSize, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder, WindowEvent,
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

/// Screen last used by the game or by a dragged window: the move mode opens
/// there once the game is over.
#[derive(Default)]
pub struct LastScreen(Mutex<Option<Screen>>);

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

fn screen(monitor: &Monitor) -> Screen {
    Screen {
        x: monitor.position().x,
        y: monitor.position().y,
        width: monitor.size().width,
        height: monitor.size().height,
        scale: monitor.scale_factor(),
    }
}

/// L'écran montrant `point` (et retenu) ; sinon le dernier retenu s'il est
/// toujours branché, sinon le principal.
fn screen_for(app: &AppHandle, point: Option<(i32, i32)>) -> tauri::Result<Screen> {
    let screens: Vec<Screen> = app.available_monitors()?.iter().map(screen).collect();
    let state = app.state::<LastScreen>();
    let mut last = state.0.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(found) = point.and_then(|p| screen_at(&screens, p)) {
        *last = Some(screens[found]);
        return Ok(screens[found]);
    }
    if let Some(kept) = last.filter(|kept| screens.contains(kept)) {
        return Ok(kept);
    }
    // Lâché avant d'interroger le fil principal, qui peut lui aussi venir ici.
    drop(last);
    Ok(app.primary_monitor()?.map_or(
        Screen {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
            scale: 1.0,
        },
        |m| screen(&m),
    ))
}

/// Écran, position et taille voulues par les réglages : l'écran du jeu.
fn wanted(app: &AppHandle) -> tauri::Result<(Screen, Area, f64)> {
    let screen = screen_for(app, hpl_record::game_window_center())?;
    let size = screen.logical_size();
    let core = app.state::<Core>();
    let s = core.settings.read().unwrap_or_else(|e| e.into_inner());
    let area = panel_area(size, s.overlay_position, s.overlay_scale);
    let zoom = f64::from(scale_percent(s.overlay_scale)) / 100.0;
    Ok((screen, area, zoom))
}

/// En pixels physiques : des pixels logiques seraient convertis avec l'échelle
/// de l'écran que la fenêtre quitte.
fn place(window: &WebviewWindow, (screen, area, zoom): (Screen, Area, f64)) -> tauri::Result<()> {
    let ((x, y), (width, height)) = screen.to_physical(area);
    let position = PhysicalPosition::new(x, y);
    window.set_position(position)?;
    window.set_size(PhysicalSize::new(width, height))?;
    // Windows redimensionne en changeant d'échelle, et peut alors la décaler.
    window.set_position(position)?;
    window.set_zoom(zoom)
}

/// Une fenêtre transparente au premier plan ; `editing` la rend cliquable.
fn build(app: &AppHandle, label: &str, kind: &str, editing: bool) -> tauri::Result<WebviewWindow> {
    let at = wanted(app)?;
    let area = at.1;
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
    place(&window, at)?;
    Ok(window)
}

/// Ouvre la fenêtre de la partie, ou la replace (un réglage a pu changer).
fn open(app: &AppHandle) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window(WINDOW) {
        // Being moved by hand: not put back under the player's mouse.
        if app.state::<Lock>().unlocked.load(Ordering::SeqCst) {
            return Ok(());
        }
        return place(&window, wanted(app)?);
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
        let at = window.outer_position()?;
        let size = window.outer_size()?;
        let middle = (
            at.x + (size.width / 2) as i32,
            at.y + (size.height / 2) as i32,
        );
        let scale = app
            .state::<Core>()
            .settings
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .overlay_scale;
        Ok(screen_for(app, Some(middle))?.snapped((at.x, at.y), scale))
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
            let moved = wanted(&app).and_then(|at| place(&window, at));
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

/// Les tableaux de build du champion joué, dans la tranche du joueur.
async fn champion_details(
    app: &AppHandle,
    champion: u32,
    role: Option<Role>,
    bracket: TierRange,
) -> Result<ChampionDetails, ProfileErrorKind> {
    let role = role.and_then(|r| serde_json::to_value(r).ok());
    app.state::<Core>()
        .meta
        .champion_details(
            champion,
            role.as_ref().and_then(|v| v.as_str()),
            Some(bracket.min.as_param()),
            bracket.max.map(|t| t.as_riot()),
        )
        .await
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
        // Tables et icônes du champion : une demande par partie.
        let mut details = BuildMemo::<ChampionDetails>::default();
        // Les mêmes à tous les rangs, pour les objets qui manquent de parties.
        let mut wide = BuildMemo::<ChampionDetails>::default();
        let mut kit = BuildMemo::<Vec<Ability>>::default();
        let mut reads = Misses::default();
        loop {
            tokio::time::sleep(POLL).await;
            // Comme en Sélection et sur « En cours », pas le rang du joueur.
            let bracket = BUILDS;
            let wanted = {
                let core = app.state::<Core>();
                let enabled = core
                    .settings
                    .read()
                    .unwrap_or_else(|e| e.into_inner())
                    .overlay_enabled;
                let state = core.state.borrow();
                let in_game = state.phase == GameflowPhase::InProgress;
                enabled && in_game
            };
            // Réglages désactivés ou hors partie : rien n'est lu ni copié.
            if !wanted {
                build.clear();
                details.clear();
                wide.clear();
                kit.clear();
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
            let (imported, lanes) = {
                let core = app.state::<Core>();
                let state = core.state.borrow();
                (state.imported_build.clone(), state.lanes.clone())
            };
            // Ma voie : choisie en partie, celle de la sélection, puis celle du jeu.
            let role = champion
                .and_then(|id| lanes.mine(id))
                .or_else(|| role_of(&game.me.position));
            // Ce qui a été importé (variante, matchup) passe avant le serveur,
            // sauf si la voie a été changée depuis.
            let imported = champion
                .and_then(|id| imported_for(imported.as_ref(), id).cloned())
                .filter(|b| lanes.chosen.is_none_or(|c| c.role == b.role));
            // Build déjà connu : le serveur n'est pas interrogé.
            if imported.is_some() {
                build.clear();
            } else if let Some(champion) = champion {
                if build.needs(champion, role, bracket) {
                    let answer = usual(&stats_client, champion, role).await;
                    if let Err(e) = &answer {
                        tracing::debug!("overlay, build indisponible : {e}");
                    }
                    build.answer(champion, role, bracket, answer);
                }
            }
            // Voie trop rare : le serveur a donné le build de la voie habituelle.
            let role = imported.as_ref().or(build.stats()).map(|s| s.role).or(role);
            if let Some(champion) = champion {
                for (memo, range) in [(&mut details, BUILDS), (&mut wide, EVERY_RANK)] {
                    if !memo.needs(champion, role, range) {
                        continue;
                    }
                    let answer = champion_details(&app, champion, role, range).await;
                    if let Err(e) = &answer {
                        tracing::debug!("overlay, tableaux indisponibles : {e:?}");
                    }
                    let settled = matches!(answer, Ok(_) | Err(ProfileErrorKind::NotFound));
                    memo.keep(champion, role, range, answer.ok(), settled);
                }
                if kit.needs(champion, None, bracket) {
                    let answer = data.champion_kit(None, champion).await;
                    if let Err(e) = &answer {
                        tracing::debug!("overlay, icônes des sorts indisponibles : {e}");
                    }
                    let settled = answer.is_ok();
                    kit.keep(champion, None, bracket, answer.ok(), settled);
                }
            }
            let shown = imported.as_ref().or(build.stats());
            let mut view = overlay_state(&game, &data, shown);
            if let (Some(stats), Some(tables)) = (shown, details.value().or(wide.value())) {
                add_late_items(&mut view, &data, stats, tables, wide.value());
            }
            if let Some(abilities) = kit.value() {
                add_icons(&mut view, abilities);
            }
            let (solid, opacity) = {
                let core = app.state::<Core>();
                let s = core.settings.read().unwrap_or_else(|e| e.into_inner());
                (s.overlay_solid, s.overlay_opacity)
            };
            (view.solid, view.opacity) = (solid, opacity);
            view.unlocked = app.state::<Lock>().unlocked.load(Ordering::SeqCst);
            let changed = remember(
                &mut app
                    .state::<Latest>()
                    .0
                    .lock()
                    .unwrap_or_else(|e| e.into_inner()),
                &view,
            );
            if let Err(e) = open(&app) {
                tracing::warn!("ouverture de l'overlay : {e}");
                continue;
            }
            // Une fenêtre neuve lit le dernier contenu en s'ouvrant.
            if changed {
                if let Err(e) = app.emit_to(WINDOW, EVENT, &view) {
                    tracing::warn!("émission de {EVENT} impossible : {e}");
                }
            }
        }
    });
}
