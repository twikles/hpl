//! Notifications du système : « Partie trouvée » (phase `ReadyCheck`) et
//! « Import fait », seulement quand la fenêtre est cachée et que le réglage
//! `notifications` est actif. Notification seule : HPL n'accepte jamais la
//! partie à la place du joueur.

use crate::{Core, MAIN_WINDOW};
use hpl_shared::{
    AppState, GameflowPhase, ImportResult, Language, NativeText, NotificationKind, PartResult,
};
use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;

/// Une notification à afficher.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Notice {
    ReadyCheck,
    ImportDone,
    ImportPartial,
}

impl Notice {
    /// Le choix des réglages qui la coupe.
    fn kind(self) -> NotificationKind {
        match self {
            Notice::ReadyCheck => NotificationKind::ReadyCheck,
            Notice::ImportDone => NotificationKind::ImportDone,
            Notice::ImportPartial => NotificationKind::ImportFailed,
        }
    }

    fn text(self, language: Language) -> (&'static str, &'static str) {
        let (title, body) = match self {
            Notice::ReadyCheck => (NativeText::ReadyTitle, NativeText::ReadyBody),
            Notice::ImportDone => (NativeText::ImportTitle, NativeText::ImportBody),
            Notice::ImportPartial => (NativeText::PartialTitle, NativeText::PartialBody),
        };
        (language.text(title), language.text(body))
    }
}

/// Notifications dues au passage de `prev` à `next` : une seule par
/// transition (entrée en `ReadyCheck`, nouvel import), aucune si le réglage
/// est coupé ou si la fenêtre est active (visible, non minimisée, au premier
/// plan). Une partie décochée n'est pas une erreur : le cœur la rapporte `Ok`.
pub fn notices(
    prev: &AppState,
    next: &AppState,
    enabled: bool,
    window_active: bool,
) -> Vec<Notice> {
    if !enabled || window_active {
        return Vec::new();
    }
    let mut out = Vec::new();
    if prev.phase != GameflowPhase::ReadyCheck && next.phase == GameflowPhase::ReadyCheck {
        out.push(Notice::ReadyCheck);
    }
    if let Some(import) = &next.last_import {
        if next.last_import != prev.last_import {
            out.push(if all_ok(&import.result) {
                Notice::ImportDone
            } else {
                Notice::ImportPartial
            });
        }
    }
    out
}

fn all_ok(r: &ImportResult) -> bool {
    [r.runes, r.spells, r.items]
        .iter()
        .all(|p| *p == PartResult::Ok)
}

/// Fenêtre visible, non minimisée et au premier plan : l'utilisateur la regarde.
pub(crate) fn window_active(app: &AppHandle) -> bool {
    app.get_webview_window(MAIN_WINDOW)
        .map(|w| {
            w.is_visible().unwrap_or(false)
                && !w.is_minimized().unwrap_or(false)
                && w.is_focused().unwrap_or(false)
        })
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
            // Copie : aucun verrou gardé pendant l'affichage.
            let choice = settings.read().unwrap_or_else(|e| e.into_inner()).clone();
            let language = choice.language;
            let due = notices(&prev, &next, choice.notifications, window_active(&app));
            for notice in due.into_iter().filter(|n| choice.notifies(n.kind())) {
                let (title, mut body) = notice.text(language);
                // ARAM : pas de page de runes à annoncer.
                if notice == Notice::ImportDone && next.off_rift.is_some() {
                    body = language.text(NativeText::AramImportBody);
                }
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
            stats_cached: false,
            draft: None,
            build_choice: Default::default(),
            off_rift: None,
            imported_build: None,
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
    fn silent_when_disabled_or_window_active() {
        let lobby = state(GameflowPhase::Matchmaking);
        let ready = state(GameflowPhase::ReadyCheck);
        assert!(notices(&lobby, &ready, false, false).is_empty());
        assert!(notices(&lobby, &ready, true, true).is_empty());
    }

    fn with_import(items: PartResult) -> AppState {
        let mut s = state(GameflowPhase::ChampSelect);
        s.last_import = Some(LastImport {
            at_ms: 1,
            result: ImportResult {
                runes: PartResult::Ok,
                spells: PartResult::Ok,
                items,
                runes_error: None,
                spells_error: None,
                items_error: None,
            },
        });
        s
    }

    #[test]
    fn full_import_notifies_once() {
        // Une partie décochée est rapportée `Ok` : elle compte comme réussie.
        let before = state(GameflowPhase::ChampSelect);
        let after = with_import(PartResult::Ok);
        assert_eq!(
            notices(&before, &after, true, false),
            vec![Notice::ImportDone]
        );
        assert!(notices(&after, &after.clone(), true, false).is_empty());
    }

    #[test]
    fn partial_import_gets_the_partial_notice() {
        let before = state(GameflowPhase::ChampSelect);
        let failed = with_import(PartResult::Error);
        assert_eq!(
            notices(&before, &failed, true, false),
            vec![Notice::ImportPartial]
        );
        assert_ne!(
            Notice::ImportPartial.text(Language::Fr),
            Notice::ImportDone.text(Language::Fr)
        );
        assert!(notices(&failed, &failed.clone(), true, false).is_empty());
    }
}
