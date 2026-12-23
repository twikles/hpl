//! Commandes des réglages.

use crate::{apply_autostart, send, settings, CommandError, Core};
use hpl_lcu::Command;
use hpl_shared::{
    apply_invite, AccountOrigin, AccountsState, Invite, InviteError, InviteResult, InviteStatus,
    LinkedAccount, ProfileErrorKind, RiotId, Settings,
};
use tauri::{AppHandle, Manager, State};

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
        || old.region != new.region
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
    let mut settings = settings::normalize(settings);
    let launch = settings.launch_at_startup;
    let language = settings.language;
    let auto_import = settings.auto_import;
    // Un seul verrou en écriture (sans `await`) pour lire les comptes,
    // enregistrer et publier : les écritures du fichier sont sérialisées.
    let refresh = {
        let mut current = core.settings.write().unwrap_or_else(|e| e.into_inner());
        // Les comptes ne changent que par leurs commandes : une copie périmée
        // venue de l'écran Réglages ne doit pas les écraser.
        settings.accounts = current.accounts.clone();
        settings.active_account = current.active_account.clone();
        // Même règle : la position ne change que par le mode déplacement.
        settings.overlay_position = current.overlay_position;
        // Un écran resté ouvert ne doit pas redemander le guide déjà terminé.
        settings.onboarding_done |= current.onboarding_done;
        settings.migrate_accounts();
        settings::save(&core.config_dir, &settings)?;
        let refresh = needs_refresh(&current, &settings);
        *current = settings;
        refresh
    };
    apply_autostart(&app, launch);
    crate::tray::set_language(&app, language);
    crate::tray::set_auto_import(&app, auto_import);
    if refresh {
        send(&core, Command::Refresh).await?;
    }
    Ok(())
}

/// Importe l'adresse et la clé d'un lien `hpl://join?server=…&key=…`. Si des
/// réglages différents existent déjà, rien ne change tant que `confirmed`
/// est faux (`needs_confirmation`). Ni le lien ni la clé ne sont journalisés,
/// et la réponse ne contient pas la clé.
#[tauri::command]
pub async fn import_invite(
    core: State<'_, Core>,
    link: String,
    confirmed: bool,
) -> Result<InviteResult, InviteError> {
    let invite = Invite::parse(&link)?;
    let server_url = invite.server_url().to_string();
    let applied = {
        let mut current = core.settings.write().unwrap_or_else(|e| e.into_inner());
        match apply_invite(&current, &invite, confirmed) {
            None => false,
            Some(next) => {
                if let Err(e) = settings::save(&core.config_dir, &next) {
                    tracing::warn!("invitation non enregistrée : {e}");
                    return Err(InviteError::SaveFailed);
                }
                *current = next;
                true
            }
        }
    };
    if !applied {
        return Ok(InviteResult {
            status: InviteStatus::NeedsConfirmation,
            server_url,
        });
    }
    // L'adresse ou la clé a changé : les stats affichées sont à redemander.
    if send(&core, Command::Refresh).await.is_err() {
        tracing::warn!("invitation : cœur arrêté, stats non rafraîchies");
    }
    Ok(InviteResult {
        status: InviteStatus::Imported,
        server_url,
    })
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// Applique `change` aux réglages, enregistre, puis publie. Rien ne change si
/// l'écriture échoue. `change` renvoie `false` pour signaler « rien à faire ».
fn update_accounts(
    core: &Core,
    change: impl FnOnce(&mut Settings) -> bool,
) -> Result<AccountsState, CommandError> {
    let mut current = core.settings.write().unwrap_or_else(|e| e.into_inner());
    let mut next = current.clone();
    if change(&mut next) {
        settings::save(&core.config_dir, &next)?;
        *current = next;
    }
    Ok(current.accounts_state())
}

#[tauri::command]
pub fn list_accounts(core: State<'_, Core>) -> AccountsState {
    core.settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .accounts_state()
}

/// Lie un compte saisi à la main : le serveur vérifie que le Riot ID existe
/// (profil, cache existant) avant l'ajout. Le compte ajouté devient actif.
#[tauri::command]
pub async fn add_account(
    core: State<'_, Core>,
    game_name: String,
    tag_line: String,
) -> Result<AccountsState, ProfileErrorKind> {
    let id =
        RiotId::parse(&format!("{game_name}#{tag_line}")).ok_or(ProfileErrorKind::InvalidRiotId)?;
    let profile = core.profiles.profile(&id).await?;
    let account = LinkedAccount {
        riot_id: RiotId {
            game_name: profile.game_name,
            tag_line: profile.tag_line,
        },
        puuid: profile.puuid,
        region: String::new(),
        profile_icon_id: profile.profile_icon_id,
        summoner_level: profile.summoner_level,
        last_used_ms: now_ms(),
        origin: AccountOrigin::Manual,
    };
    update_accounts(&core, |s| {
        s.link_account(account);
        true
    })
    .map_err(|e| {
        tracing::warn!("compte non enregistré : {e}");
        ProfileErrorKind::Server
    })
}

#[tauri::command]
pub fn remove_account(
    core: State<'_, Core>,
    game_name: String,
    tag_line: String,
) -> Result<AccountsState, CommandError> {
    let id = RiotId {
        game_name,
        tag_line,
    };
    update_accounts(&core, |s| s.remove_account(&id))
}

#[tauri::command]
pub fn set_active_account(
    core: State<'_, Core>,
    game_name: String,
    tag_line: String,
) -> Result<AccountsState, CommandError> {
    let id = RiotId {
        game_name,
        tag_line,
    };
    update_accounts(&core, |s| s.set_active_account(&id, now_ms()))
}

/// Copie les journaux en un seul fichier dans Téléchargements et renvoie son
/// chemin, à joindre à un signalement. Les journaux ne contiennent ni clé ni
/// lien d'invitation.
#[tauri::command]
pub fn export_logs(app: AppHandle) -> Result<String, CommandError> {
    let path = hpl_lcu::local_data::export_logs(
        &app.path().app_log_dir()?,
        &app.path().download_dir()?,
        now_ms() / 1000,
    )?;
    Ok(path.display().to_string())
}

/// Efface les données gardées sur la machine (notes, amis, collection) et
/// remet les réglages, comptes compris, à leurs valeurs d'origine.
#[tauri::command]
pub async fn reset_local_data(app: AppHandle, core: State<'_, Core>) -> Result<(), CommandError> {
    let fresh = Settings::default();
    let launch = fresh.launch_at_startup;
    let auto_import = fresh.auto_import;
    {
        let mut current = core.settings.write().unwrap_or_else(|e| e.into_inner());
        hpl_lcu::local_data::erase(&core.config_dir)?;
        settings::save(&core.config_dir, &fresh)?;
        *current = fresh;
    }
    apply_autostart(&app, launch);
    crate::tray::set_auto_import(&app, auto_import);
    send(&core, Command::Refresh).await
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
            &other(|s| s.region = hpl_shared::Region::Kr)
        ));
        assert!(needs_refresh(
            &old,
            &other(|s| s.stats_bracket = Some(hpl_shared::Bracket::Gold))
        ));
        assert!(!needs_refresh(&old, &other(|s| s.auto_import = false)));
    }
}
