//! Overlay en jeu : une petite fenêtre au premier plan, qui laisse passer les
//! clics, visible seulement pendant une partie et si le réglage est activé.
//! Rien n'est injecté dans le jeu : en plein écran exclusif elle reste derrière.

use crate::Core;
use hpl_lcu::{overlay_state, LiveGameClient, StatsClient, StatsSource};
use hpl_shared::{ChampionStats, GameflowPhase, OverlayState, Role, TierRange};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

const WINDOW: &str = "overlay";
const EVENT: &str = "hpl://overlay";
const POLL: Duration = Duration::from_secs(5);
const WIDTH: f64 = 300.0;
const HEIGHT: f64 = 300.0;

/// Dernier contenu, pour la fenêtre qui vient de s'ouvrir.
#[derive(Default)]
pub struct Latest(Mutex<Option<OverlayState>>);

#[tauri::command]
pub fn get_overlay(latest: tauri::State<'_, Latest>) -> Option<OverlayState> {
    latest.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

fn open(app: &AppHandle) -> tauri::Result<()> {
    if app.get_webview_window(WINDOW).is_some() {
        return Ok(());
    }
    // Bord droit de l'écran principal.
    let x = app.primary_monitor()?.map_or(0.0, |m| {
        (f64::from(m.size().width) / m.scale_factor() - WIDTH - 12.0).max(0.0)
    });
    let window = WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App("index.html".into()))
        .initialization_script("window.__HPL_OVERLAY__ = true;")
        .title("HPL overlay")
        .inner_size(WIDTH, HEIGHT)
        .position(x, 160.0)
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

fn close(app: &AppHandle) {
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
            if let Err(e) = app.emit_to(WINDOW, EVENT, &view) {
                tracing::warn!("émission de {EVENT} impossible : {e}");
            }
        }
    });
}
