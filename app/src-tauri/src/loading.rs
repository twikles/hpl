//! Fenêtre de l'écran de chargement : une fenêtre HPL à part, au premier plan
//! sans prendre le focus, ouverte pendant que la partie charge et fermée quand
//! son horloge démarre. Rien n'est injecté dans le jeu : en plein écran
//! exclusif elle reste derrière. Désactivée par défaut.

use crate::Core;
use hpl_lcu::loading::{LoadingAction, LoadingGate, LoadingInput};
use hpl_lcu::LiveGameClient;
use hpl_shared::{GameflowPhase, NativeText};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

const WINDOW: &str = "loading";
const POLL: Duration = Duration::from_secs(2);
const WIDTH: f64 = 1000.0;
const HEIGHT: f64 = 640.0;

/// Avec ses décorations : le joueur peut la déplacer ou la fermer.
fn open(app: &AppHandle) -> tauri::Result<()> {
    if app.get_webview_window(WINDOW).is_some() {
        return Ok(());
    }
    let language = app
        .state::<Core>()
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .language;
    let title = language.text(NativeText::LoadingTitle);
    WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App("index.html".into()))
        .initialization_script("window.__HPL_LOADING__ = true;")
        .title(title)
        .inner_size(WIDTH, HEIGHT)
        .center()
        .always_on_top(true)
        .focused(false)
        .build()?;
    Ok(())
}

fn close(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(WINDOW) {
        if let Err(e) = window.destroy() {
            tracing::warn!("fermeture de l'écran de chargement : {e}");
        }
    }
}

pub fn spawn(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let client = match LiveGameClient::new() {
            Ok(c) => c,
            Err(e) => {
                tracing::error!("écran de chargement indisponible : {e}");
                return;
            }
        };
        let mut gate = LoadingGate::default();
        loop {
            tokio::time::sleep(POLL).await;
            let (enabled, phase, queue_id) = {
                let core = app.state::<Core>();
                let enabled = core
                    .settings
                    .read()
                    .unwrap_or_else(|e| e.into_inner())
                    .loading_screen_enabled;
                let state = core.state.borrow();
                (enabled, state.phase.clone(), state.queue_id)
            };
            // L'horloge du jeu n'est lue que si la fenêtre peut servir.
            let game_time = match enabled && phase == GameflowPhase::InProgress {
                true => client.game_time().await,
                false => None,
            };
            let input = LoadingInput {
                enabled,
                phase,
                queue_id,
                game_time,
                window_exists: app.get_webview_window(WINDOW).is_some(),
            };
            match gate.step(&input, Instant::now()) {
                LoadingAction::Open => {
                    if let Err(e) = open(&app) {
                        tracing::warn!("ouverture de l'écran de chargement : {e}");
                    }
                }
                LoadingAction::Close => close(&app),
                LoadingAction::Nothing => {}
            }
        }
    });
}
