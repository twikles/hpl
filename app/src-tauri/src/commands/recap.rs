//! Récap de fin de partie : tâche de fond, évènement `hpl://recap` et commande
//! `get_recap`.

use crate::Core;
use hpl_lcu::{run_recap, LcuRecapSource};
use hpl_shared::Recap;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::watch;

/// Évènement porteur du récap (écouté par `app/ui/src/bridge/recap.ts`).
const RECAP_EVENT: &str = "hpl://recap";

pub struct RecapState(watch::Receiver<Option<Recap>>);

/// Récap de la dernière partie, `None` hors fin de partie.
#[tauri::command]
pub fn get_recap(recap: State<'_, RecapState>) -> Option<Recap> {
    recap.0.borrow().clone()
}

/// À appeler après `app.manage(Core)`.
pub fn spawn(app: AppHandle) {
    let state = app.state::<Core>().state.clone();
    let (tx, mut rx) = watch::channel(None);
    app.manage(RecapState(rx.clone()));
    tauri::async_runtime::spawn(run_recap(state, LcuRecapSource, tx));
    tauri::async_runtime::spawn(async move {
        while rx.changed().await.is_ok() {
            let recap = rx.borrow_and_update().clone();
            if let Err(e) = app.emit(RECAP_EVENT, &recap) {
                tracing::warn!("émission de {RECAP_EVENT} impossible : {e}");
            }
        }
    });
}
