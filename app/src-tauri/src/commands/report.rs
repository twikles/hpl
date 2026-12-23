//! État du serveur, « Signaler un problème » et remontée des erreurs.
//! Le filtrage et les limites sont dans `hpl_lcu::report` (testés).

use crate::Core;
use hpl_lcu::report::{build, recent_logs, secrets, ErrorWatch};
use hpl_shared::{head, ProfileErrorKind, ReportKind};
use std::time::Duration;
use tauri::{AppHandle, Manager, State};

/// Cadence de relecture des journaux à la recherche d'erreurs.
const WATCH_EVERY: Duration = Duration::from_secs(60);
/// Octets d'une erreur de l'interface écrite au journal, au plus.
const UI_ERROR_MAX: usize = 500;

/// Le serveur répond-il, avec la clé des réglages ? (lecture de base, mise en
/// cache par le serveur : aucun appel Riot).
#[tauri::command]
pub async fn check_server(core: State<'_, Core>) -> Result<(), ProfileErrorKind> {
    core.meta.home(None, None).await.map(|_| ())
}

/// Nom d'utilisateur et de PC, à masquer.
fn machine() -> Vec<String> {
    ["USERNAME", "COMPUTERNAME"]
        .into_iter()
        .filter_map(|v| std::env::var(v).ok())
        .collect()
}

fn log_text(app: &AppHandle) -> String {
    app.path()
        .app_log_dir()
        .map(|dir| recent_logs(&dir))
        .unwrap_or_default()
}

async fn send(
    app: &AppHandle,
    core: &Core,
    kind: ReportKind,
    description: &str,
) -> Result<(), ProfileErrorKind> {
    let known = {
        let settings = core.settings.read().unwrap_or_else(|e| e.into_inner());
        secrets(&settings, &machine())
    };
    let version = app.package_info().version.to_string();
    let report = build(kind, &version, description, &log_text(app), &known);
    core.meta.send_report(&report).await
}

#[tauri::command]
pub async fn send_report(
    app: AppHandle,
    core: State<'_, Core>,
    description: String,
) -> Result<(), ProfileErrorKind> {
    send(&app, &core, ReportKind::Manual, &description).await
}

/// Une erreur de l'interface rejoint le journal, d'où la remontée la reprend.
#[tauri::command]
pub fn report_ui_error(message: String) {
    let line = message.replace(['\r', '\n'], " ");
    tracing::error!("interface : {}", head(&line, UI_ERROR_MAX));
}

/// Les paniques rejoignent le journal (une build release n'a pas de console).
pub fn log_panics() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        tracing::error!("panique : {}", info.to_string().replace('\n', " "));
        previous(info);
    }));
}

/// Envoie les nouvelles erreurs du journal, sauf si le réglage est coupé.
pub fn spawn(app: AppHandle) {
    let mut watch = ErrorWatch::new(&log_text(&app));
    let started = std::time::Instant::now();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(WATCH_EVERY).await;
            let Some(errors) = watch.pending(&log_text(&app), started.elapsed().as_secs()) else {
                continue;
            };
            let core = app.state::<Core>();
            // Coupé : les erreurs sont lues puis oubliées, pas gardées pour plus tard.
            let enabled = core
                .settings
                .read()
                .unwrap_or_else(|e| e.into_inner())
                .send_errors;
            if !enabled {
                continue;
            }
            if let Err(e) = send(&app, &core, ReportKind::Auto, &errors).await {
                tracing::debug!("erreurs non remontées : {e:?}");
            }
        }
    });
}
