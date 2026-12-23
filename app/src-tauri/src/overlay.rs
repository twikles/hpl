//! Overlay en jeu : une petite fenêtre au premier plan, qui laisse passer les
//! clics, visible seulement pendant une partie et si le réglage est activé.
//! Rien n'est injecté dans le jeu : en plein écran exclusif elle reste derrière.

use crate::Core;
use hpl_lcu::{overlay_state, LiveGameClient, StatsClient, StatsSource};
use hpl_shared::{ChampionStats, GameflowPhase, OverlayState, Role, TierRange};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, WebviewUrl, WebviewWindowBuilder,
};

const WINDOW: &str = "overlay";
const EVENT: &str = "hpl://overlay";
const POLL: Duration = Duration::from_secs(5);
const SKILLS_WINDOW: &str = "overlay-skills";
const WIDTH: f64 = 200.0;
const HEIGHT: f64 = 300.0;

/// Dernier contenu, pour la fenêtre qui vient de s'ouvrir.
#[derive(Default)]
pub struct Latest(Mutex<Option<OverlayState>>);

#[tauri::command]
pub fn get_overlay(latest: tauri::State<'_, Latest>) -> Option<OverlayState> {
    latest.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

/// Position et taille, en pixels logiques.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Area {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Panneau : bord droit de l'écran.
fn panel_area(screen_width: f64) -> Area {
    Area {
        x: (screen_width - WIDTH - 8.0).max(0.0),
        y: 160.0,
        width: WIDTH,
        height: HEIGHT,
    }
}

/// Fenêtre posée sur les quatre sorts Q W E R : quatre colonnes, les icônes en
/// bas, la flèche au-dessus. Proportions du HUD par défaut estimées sur la
/// hauteur de l'écran (non vérifiées en jeu) : les réglages les corrigent.
fn skills_area(screen: (f64, f64), dx: i32, dy: i32, scale: u32) -> Area {
    let (screen_width, screen_height) = screen;
    let scale = if scale == 0 {
        1.0
    } else {
        f64::from(scale.clamp(50, 200)) / 100.0
    };
    let pitch = screen_height * 0.047 * scale;
    let first_center = screen_width / 2.0 - screen_height * 0.135 * scale;
    let icons_center = screen_height - screen_height * 0.085 * scale;
    Area {
        x: first_center - pitch / 2.0 + f64::from(dx),
        y: icons_center - pitch * 1.5 + f64::from(dy),
        width: pitch * 4.0,
        height: pitch * 2.0,
    }
}

fn screen_size(app: &AppHandle) -> tauri::Result<(f64, f64)> {
    Ok(app.primary_monitor()?.map_or((1920.0, 1080.0), |m| {
        let size = m.size().to_logical::<f64>(m.scale_factor());
        (size.width, size.height)
    }))
}

/// Ouvre la fenêtre, ou la replace (un réglage a pu changer).
fn show(app: &AppHandle, label: &str, kind: &str, area: Area) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window(label) {
        window.set_size(LogicalSize::new(area.width, area.height))?;
        return window.set_position(LogicalPosition::new(area.x, area.y));
    }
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
        .focusable(false)
        .resizable(false)
        .build()?;
    window.set_ignore_cursor_events(true)
}

fn open(app: &AppHandle) -> tauri::Result<()> {
    let screen = screen_size(app)?;
    let (dx, dy, scale) = {
        let core = app.state::<Core>();
        let s = core.settings.read().unwrap_or_else(|e| e.into_inner());
        (s.overlay_skill_x, s.overlay_skill_y, s.overlay_skill_scale)
    };
    show(app, WINDOW, "panel", panel_area(screen.0))?;
    show(
        app,
        SKILLS_WINDOW,
        "skills",
        skills_area(screen, dx, dy, scale),
    )
}

fn close(app: &AppHandle) {
    for label in [WINDOW, SKILLS_WINDOW] {
        if let Some(window) = app.get_webview_window(label) {
            // `destroy` : pas de `CloseRequested`, réservé à la fenêtre principale.
            if let Err(e) = window.destroy() {
                tracing::warn!("fermeture de l'overlay : {e}");
            }
        }
    }
}

fn role_of(position: &str) -> Option<Role> {
    Role::from_team_position(position)
}

pub fn spawn(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let client = match LiveGameClient::new() {
            Ok(c) => c,
            Err(e) => {
                tracing::error!("overlay indisponible : {e}");
                return;
            }
        };
        let stats_client = StatsClient::new(app.state::<Core>().settings.clone());
        // Build déjà lu pour ce champion et ce rôle.
        let mut build: Option<(u32, Option<Role>, ChampionStats)> = None;
        loop {
            tokio::time::sleep(POLL).await;
            let (enabled, in_game, bracket, data) = {
                let core = app.state::<Core>();
                let enabled = core
                    .settings
                    .read()
                    .unwrap_or_else(|e| e.into_inner())
                    .overlay_enabled;
                let state = core.state.borrow();
                let bracket = TierRange {
                    min: state.bracket,
                    max: state.bracket_max,
                };
                let in_game = state.phase == GameflowPhase::InProgress;
                drop(state);
                let data = core.static_data.borrow().clone();
                (enabled, in_game, bracket, data)
            };
            let game = if enabled && in_game {
                client.read().await
            } else {
                build = None;
                None
            };
            let Some(game) = game else {
                close(&app);
                continue;
            };
            let champion = data.champion_id_by_key(&game.me.champion_key);
            let role = role_of(&game.me.position);
            if let Some(champion) = champion {
                if !matches!(&build, Some((c, r, _)) if *c == champion && *r == role) {
                    match stats_client.stats(champion, role, bracket).await {
                        Ok(s) => build = Some((champion, role, s)),
                        // Sans build, les contres restent affichés ; nouvel essai ensuite.
                        Err(e) => tracing::debug!("overlay, build indisponible : {e}"),
                    }
                }
            }
            let stats = build
                .as_ref()
                .filter(|(c, _, _)| Some(*c) == champion)
                .map(|(_, _, s)| s);
            let view = overlay_state(&game, &data, stats);
            *app.state::<Latest>()
                .0
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = Some(view.clone());
            if let Err(e) = open(&app) {
                tracing::warn!("ouverture de l'overlay : {e}");
                continue;
            }
            for label in [WINDOW, SKILLS_WINDOW] {
                if let Err(e) = app.emit_to(label, EVENT, &view) {
                    tracing::warn!("émission de {EVENT} impossible : {e}");
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skill_window_stays_at_the_bottom_and_follows_the_settings() {
        let base = skills_area((1920.0, 1080.0), 0, 0, 0);
        assert!(base.x > 0.0 && base.x + base.width < 1920.0);
        assert!(base.y + base.height < 1080.0 && base.y > 800.0);
        let moved = skills_area((1920.0, 1080.0), 10, -5, 100);
        assert_eq!((moved.x, moved.y), (base.x + 10.0, base.y - 5.0));
        assert!(skills_area((1920.0, 1080.0), 0, 0, 150).width > base.width);
    }
}
