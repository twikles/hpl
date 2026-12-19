//! Notifications du système : « Partie trouvée » (phase `ReadyCheck`) et
//! « Import fait », seulement quand la fenêtre est cachée et que le réglage
//! `notifications` est actif. Notification seule : HPL n'accepte jamais la
//! partie à la place du joueur.

use crate::{Core, MAIN_WINDOW};
use hpl_shared::{AppState, GameflowPhase};
use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;

const TITLE_READY: &str = "Partie trouvée";
const BODY_READY: &str = "Ouvre le client League pour accepter.";
const TITLE_IMPORT: &str = "Import fait";
const BODY_IMPORT: &str = "Runes, sorts et objets sont prêts dans le client.";

/// Une notification à afficher.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Notice {
    ReadyCheck,
    ImportDone,
}

impl Notice {
    fn text(self) -> (&'static str, &'static str) {
        match self {
            Notice::ReadyCheck => (TITLE_READY, BODY_READY),
            Notice::ImportDone => (TITLE_IMPORT, BODY_IMPORT),
        }
    }
}

/// Notifications dues au passage de `prev` à `next` : une seule par
/// transition (entrée en `ReadyCheck`, nouvel import), aucune si le réglage
/// est coupé ou si la fenêtre est visible.
pub fn notices(
    prev: &AppState,
    next: &AppState,
    enabled: bool,
    window_visible: bool,
) -> Vec<Notice> {
    if !enabled || window_visible {
        return Vec::new();
    }
    let mut out = Vec::new();
    if prev.phase != GameflowPhase::ReadyCheck && next.phase == GameflowPhase::ReadyCheck {
        out.push(Notice::ReadyCheck);
    }
    if next.last_import.is_some() && next.last_import != prev.last_import {
        out.push(Notice::ImportDone);
    }
    out
}

fn window_visible(app: &AppHandle) -> bool {
    app.get_webview_window(MAIN_WINDOW)
        .map(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false))
        .unwrap_or(false)
}

/// Surveille l'état de l'app en tâche de fond. À appeler après `app.manage(Core)`.
pub fn spawn(app: AppHandle) {
    let (mut rx, settings) = {
        let core = app.state::<Core>();
        (core.state.clone(), core.settings.clone())
    };
    tauri::async_runtime::spawn(async move {
        let mut prev = rx.borrow_and_update().clone();
        while rx.changed().await.is_ok() {
            let next = rx.borrow_and_update().clone();
            let enabled = settings
                .read()
                .unwrap_or_else(|e| e.into_inner())
                .notifications;
            for notice in notices(&prev, &next, enabled, window_visible(&app)) {
                let (title, body) = notice.text();
                if let Err(e) = app.notification().builder().title(title).body(body).show() {
                    tracing::warn!("notification impossible : {e}");
                }
            }
            prev = next;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use hpl_shared::{Bracket, ImportResult, LastImport, LcuState, PartResult};

    fn state(phase: GameflowPhase) -> AppState {
        AppState {
            lcu: LcuState::Connected,
            phase,
            queue_id: None,
            selection: None,
            role: None,
            stats: None,
            stats_error: None,
            loading: false,
            last_import: None,
            labels: None,
            patch: None,
            bracket: Bracket::Gold,
            bracket_max: None,
        }
    }

    #[test]
    fn entering_ready_check_notifies_once() {
        let lobby = state(GameflowPhase::Matchmaking);
        let ready = state(GameflowPhase::ReadyCheck);
        assert_eq!(
            notices(&lobby, &ready, true, false),
            vec![Notice::ReadyCheck]
        );
        // Même phase au tick suivant : pas de seconde notification.
        assert!(notices(&ready, &ready.clone(), true, false).is_empty());
    }

    #[test]
    fn silent_when_disabled_or_window_visible() {
        let lobby = state(GameflowPhase::Matchmaking);
        let ready = state(GameflowPhase::ReadyCheck);
        assert!(notices(&lobby, &ready, false, false).is_empty());
        assert!(notices(&lobby, &ready, true, true).is_empty());
    }

    #[test]
    fn new_import_notifies_once() {
        let before = state(GameflowPhase::ChampSelect);
        let mut after = before.clone();
        after.last_import = Some(LastImport {
            at_ms: 1,
            result: ImportResult {
                runes: PartResult::Ok,
                spells: PartResult::Ok,
                items: PartResult::Ok,
            },
        });
        assert_eq!(
            notices(&before, &after, true, false),
            vec![Notice::ImportDone]
        );
        assert!(notices(&after, &after.clone(), true, false).is_empty());
    }
}
