//! Commandes des réglages.

use crate::{apply_autostart, send, settings, CommandError, Core};
use hpl_lcu::Command;
use hpl_shared::Settings;
use tauri::{AppHandle, State};

#[tauri::command]
pub fn get_settings(core: State<'_, Core>) -> Settings {
    core.settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

/// Les stats affichées doivent être redemandées : l'adresse, la clé (une
/// erreur due à une mauvaise adresse ou clé disparaît sans attendre) ou le
/// rang des stats a changé.
fn needs_refresh(old: &Settings, new: &Settings) -> bool {
    old.server_url != new.server_url
        || old.access_key != new.access_key
        || old.stats_bracket != new.stats_bracket
}

/// Normalise l'adresse du serveur, enregistre sur disque, puis applique tout
/// de suite (client de stats et orchestrateur lisent le même `Arc`),
/// relance-au-démarrage compris, et redemande les stats si besoin
/// ([`needs_refresh`]). Si l'écriture échoue, rien ne change et l'erreur
/// remonte à l'UI.
#[tauri::command]
pub async fn set_settings(
    app: AppHandle,
    core: State<'_, Core>,
    settings: Settings,
) -> Result<(), CommandError> {
    let settings = settings::normalize(settings);
    settings::save(&core.config_dir, &settings)?;
    let launch = settings.launch_at_startup;
    let refresh = {
        let mut current = core.settings.write().unwrap_or_else(|e| e.into_inner());
        let refresh = needs_refresh(&current, &settings);
        *current = settings;
        refresh
    };
    apply_autostart(&app, launch);
    if refresh {
        send(&core, Command::Refresh).await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refresh_when_server_key_or_bracket_changes() {
        let old = Settings::default();
        assert!(!needs_refresh(&old, &old.clone()));
        let other = |f: fn(&mut Settings)| {
            let mut s = old.clone();
            f(&mut s);
            s
        };
        assert!(needs_refresh(
            &old,
            &other(|s| s.server_url = "http://nas".into())
        ));
        assert!(needs_refresh(&old, &other(|s| s.access_key = "k".into())));
        assert!(needs_refresh(
            &old,
            &other(|s| s.stats_bracket = Some(hpl_shared::Bracket::Gold))
        ));
        assert!(!needs_refresh(&old, &other(|s| s.auto_import = false)));
    }
}
