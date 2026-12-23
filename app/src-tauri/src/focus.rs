//! Window order around champ select, as the settings ask (all off by default).
//! The decision is in [`hpl_lcu::focus`].

use hpl_lcu::focus::{focus_move, FocusMove};
use tauri::{AppHandle, Manager};

use crate::Core;

/// Watches the app state in the background. Call after `app.manage(Core)`.
pub fn spawn(app: AppHandle) {
    let (mut rx, settings) = {
        let core = app.state::<Core>();
        (core.state.clone(), core.settings.clone())
    };
    tauri::async_runtime::spawn(async move {
        let mut prev = rx.borrow_and_update().clone();
        while rx.changed().await.is_ok() {
            let next = rx.borrow_and_update().clone();
            // The guard is dropped before any window call.
            let asked = {
                let settings = settings.read().unwrap_or_else(|e| e.into_inner());
                focus_move(&prev, &next, &settings)
            };
            match asked {
                Some(FocusMove::ShowHpl) => crate::show_main(&app),
                // Only from HPL: another program in front is left there.
                Some(FocusMove::BackToLeague) if crate::notify::window_active(&app) => {
                    back_to_league()
                }
                _ => {}
            }
            prev = next;
        }
    });
}

#[cfg(windows)]
fn back_to_league() {
    if !hpl_record::focus_league_client() {
        tracing::debug!("fenêtre du client League non ramenée devant");
    }
}

#[cfg(not(windows))]
fn back_to_league() {}
