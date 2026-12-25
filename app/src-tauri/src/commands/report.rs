//! État du serveur, « Signaler un problème » et remontée des erreurs.
//! Le filtrage et les limites sont dans `hpl_lcu::report` (testés).

use crate::Core;
use hpl_lcu::report::{build, previous_crash, recent_logs, secrets, with_crash, ErrorWatch};
use hpl_shared::{head, ProfileErrorKind, ReportKind};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager, State};

/// Cadence de relecture des journaux à la recherche d'erreurs.
const WATCH_EVERY: Duration = Duration::from_secs(60);
/// Octets d'une erreur de l'interface écrite au journal, au plus.
const UI_ERROR_MAX: usize = 500;

/// Plantage du lancement précédent, proposé dans « Signaler un problème » :
/// il ne part que si le joueur le demande.
pub struct LastCrash(Mutex<Option<String>>);

impl LastCrash {
    fn get(&self) -> Option<String> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn clear(&self) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
}

#[tauri::command]
pub fn has_last_crash(crash: State<'_, LastCrash>) -> bool {
    crash.get().is_some()
}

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
    crash: Option<&str>,
) -> Result<(), ProfileErrorKind> {
    let known = {
        let settings = core.settings.read().unwrap_or_else(|e| e.into_inner());
        secrets(&settings, &machine())
    };
    let version = app.package_info().version.to_string();
    let mut logs = log_text(app);
    if let Some(crash) = crash {
        logs = with_crash(&logs, crash);
    }
    let report = build(kind, &version, description, &logs, &known);
    core.meta.send_report(&report).await
}

#[tauri::command]
pub async fn send_report(
    app: AppHandle,
    core: State<'_, Core>,
    last: State<'_, LastCrash>,
    description: String,
    with_crash: bool,
) -> Result<(), ProfileErrorKind> {
    let crash = last.get().filter(|_| with_crash);
    send(
        &app,
        &core,
        ReportKind::Manual,
        &description,
        crash.as_deref(),
    )
    .await?;
    if crash.is_some() {
        last.clear();
    }
    Ok(())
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
    let logs = log_text(&app);
    app.manage(LastCrash(Mutex::new(previous_crash(&logs))));
    let mut watch = ErrorWatch::new(&logs);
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
                .send_errors_opt_in;
            if !enabled {
                continue;
            }
            if let Err(e) = send(&app, &core, ReportKind::Auto, &errors, None).await {
                tracing::debug!("erreurs non remontées : {e:?}");
            }
        }
    });
}
