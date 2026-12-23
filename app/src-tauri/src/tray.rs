//! Icône de la zone de notification et son menu clic droit :
//! Ouvrir / Import automatique (coché ou non) / Quitter.

use crate::{settings, show_main, Core};
use hpl_shared::{Language, NativeText, Settings};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

/// Identifiant de l'icône.
const TRAY_ID: &str = "main";
const ID_OPEN: &str = "open";
const ID_AUTO_IMPORT: &str = "auto_import";
const ID_QUIT: &str = "quit";

const TEXT_TOOLTIP: &str = "HPL";

/// Entrées du menu, gardées pour les renommer quand la langue change.
struct Items {
    open: MenuItem<tauri::Wry>,
    auto_import: CheckMenuItem<tauri::Wry>,
    quit: MenuItem<tauri::Wry>,
}

/// Met le menu dans la langue choisie.
pub fn set_language(app: &AppHandle, language: Language) {
    let Some(items) = app.try_state::<Items>() else {
        return;
    };
    for result in [
        items.open.set_text(language.text(NativeText::TrayOpen)),
        items
            .auto_import
            .set_text(language.text(NativeText::TrayAutoImport)),
        items.quit.set_text(language.text(NativeText::TrayQuit)),
    ] {
        if let Err(e) = result {
            tracing::warn!("menu de la zone de notification : {e}");
        }
    }
}

/// Évènement : « import automatique » changé depuis ce menu (écouté par
/// `bridge/core.ts`).
const AUTO_IMPORT_EVENT: &str = "hpl://auto-import";

/// Recoche le menu après un changement fait dans la fenêtre.
pub fn set_auto_import(app: &AppHandle, enabled: bool) {
    let Some(items) = app.try_state::<Items>() else {
        return;
    };
    if let Err(e) = items.auto_import.set_checked(enabled) {
        tracing::warn!("menu de la zone de notification : {e}");
    }
}

/// Réglages avec l'import automatique inversé.
fn with_auto_import_flipped(current: &Settings) -> Settings {
    Settings {
        auto_import: !current.auto_import,
        ..current.clone()
    }
}

/// Inverse l'import automatique : enregistre sur disque, puis applique en
/// mémoire (l'orchestrateur lit le même `Arc`). Renvoie la nouvelle valeur ;
/// si l'écriture échoue, rien ne change et la valeur actuelle est renvoyée.
fn toggle_auto_import(app: &AppHandle) -> bool {
    let core = app.state::<Core>();
    let mut current = core.settings.write().unwrap_or_else(|e| e.into_inner());
    let next = with_auto_import_flipped(&current);
    if let Err(e) = settings::save(&core.config_dir, &next) {
        tracing::warn!("import automatique : {e}");
        return current.auto_import;
    }
    *current = next;
    current.auto_import
}

/// Crée l'icône et son menu.
pub fn setup(app: &tauri::App) -> tauri::Result<()> {
    let (auto_import_now, language) = {
        let core = app.state::<Core>();
        let settings = core.settings.read().unwrap_or_else(|e| e.into_inner());
        (settings.auto_import, settings.language)
    };
    let text = |t| language.text(t);
    let open = MenuItem::with_id(app, ID_OPEN, text(NativeText::TrayOpen), true, None::<&str>)?;
    let auto_import = CheckMenuItem::with_id(
        app,
        ID_AUTO_IMPORT,
        text(NativeText::TrayAutoImport),
        true,
        auto_import_now,
        None::<&str>,
    )?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, ID_QUIT, text(NativeText::TrayQuit), true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &auto_import, &separator, &quit])?;
    let check = auto_import.clone();
    app.manage(Items {
        open: open.clone(),
        auto_import: auto_import.clone(),
        quit: quit.clone(),
    });
    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip(TEXT_TOOLTIP)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id().as_ref() {
            ID_OPEN => show_main(app),
            ID_AUTO_IMPORT => {
                let enabled = toggle_auto_import(app);
                let _ = check.set_checked(enabled);
                if let Err(e) = app.emit(AUTO_IMPORT_EVENT, enabled) {
                    tracing::warn!("émission de {AUTO_IMPORT_EVENT} impossible : {e}");
                }
            }
            ID_QUIT => crate::updater::quit(app),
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flip_changes_only_auto_import() {
        let before = Settings::default();
        let after = with_auto_import_flipped(&before);
        assert_eq!(after.auto_import, !before.auto_import);
        let back = with_auto_import_flipped(&after);
        assert_eq!(back, before);
    }
}
