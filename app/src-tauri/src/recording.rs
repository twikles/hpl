//! Enregistrement des parties : désactivé par défaut, fichiers sur ce PC dans
//! `Vidéos\HPL`, fenêtre du jeu seulement. Réglage coupé, rien n'est lu,
//! créé ni initialisé. Aucun fichier n'est jamais effacé par HPL.

use crate::{CommandError, Core};
use hpl_lcu::overlay_layout::game_running;
use hpl_lcu::LiveGameClient;
use hpl_record::{
    clip_minutes, disk_block, free_bytes, list, max_bytes, quality, Action, Clipper, Gate, Hotkeys,
    Options, Pending, Recorder, Tick, RECORDING,
};
use hpl_shared::{Recording, RecordingState, RecordingStatus};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

const EVENT: &str = "hpl://recording";
const POLL: Duration = Duration::from_secs(2);
const FOLDER: &str = "HPL";
/// À la fermeture, temps laissé à la dernière vidéo et aux clips en cours.
const SHUTDOWN_WAIT: Duration = Duration::from_secs(30);

/// Pourquoi la capture ne démarre pas : la dernière cause, dite au journal une
/// fois par partie (les essais sont nombreux).
#[derive(Default)]
struct Cause {
    last: Option<String>,
    told: bool,
}

impl Cause {
    fn keep(&mut self, cause: String) {
        self.last = Some(cause);
    }

    /// À chaque tour : la cause à écrire quand on renonce ou que la partie
    /// finit sans enregistrement.
    fn step(&mut self, state: RecordingState, in_game: bool) -> Option<String> {
        if state == RecordingState::Recording {
            self.last = None;
        }
        let over = !in_game || state == RecordingState::Failed;
        let tell = if over && !self.told {
            self.last.take()
        } else {
            None
        };
        self.told = in_game && (self.told || tell.is_some());
        tell
    }
}

/// La capture en cours et le dernier état publié.
#[derive(Default)]
pub struct Session {
    recorder: Mutex<Option<Recorder>>,
    /// Ctrl+F10 et Ctrl+F9, tenus tant qu'une capture tourne.
    keys: Mutex<Option<Hotkeys>>,
    state: Mutex<RecordingState>,
    /// Vidéo en finalisation et clips en cours d'écriture.
    writing: Pending,
    /// L'application se ferme : plus aucune capture ne démarre.
    closing: AtomicBool,
}

impl Session {
    fn clipper(&self) -> Option<Clipper> {
        self.recorder
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .and_then(Recorder::clipper)
    }

    fn take(&self) -> Option<Recorder> {
        // Lâchés hors du verrou : leur fil est attendu.
        let keys = self.keys.lock().unwrap_or_else(|e| e.into_inner()).take();
        drop(keys);
        self.recorder
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take()
    }

    /// Une capture tourne et va bien.
    fn capturing(&self) -> bool {
        self.recorder
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .is_some_and(Recorder::alive)
    }

    /// La capture s'est arrêtée sur une erreur (pas sur la fin du jeu).
    fn broken(&self) -> bool {
        self.recorder
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .is_some_and(Recorder::broken)
    }

    fn state(&self) -> RecordingState {
        *self.state.lock().unwrap_or_else(|e| e.into_inner())
    }
}

fn folder(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(app.path().video_dir()?.join(FOLDER))
}

/// Réglage activé et place maximale.
fn wanted(app: &AppHandle) -> (bool, u64) {
    let core = app.state::<Core>();
    let s = core.settings.read().unwrap_or_else(|e| e.into_inner());
    (s.recording_enabled, max_bytes(s.recording_max_gb))
}

fn options(app: &AppHandle) -> Options {
    let core = app.state::<Core>();
    let s = core.settings.read().unwrap_or_else(|e| e.into_inner());
    Options {
        quality: quality(s.recording_quality),
        clips_only: s.recording_clips_only,
        clip_minutes: clip_minutes(s.recording_clip_minutes),
    }
}

/// Ctrl+F10 : un clip ; Ctrl+F9 : un repère. Le clip s'écrit sur son propre
/// fil, le raccourci reste disponible.
fn on_shortcut(app: &AppHandle, pressed: usize) {
    let session = app.state::<Session>();
    let Some(clipper) = session.clipper() else {
        return;
    };
    if pressed == 0 {
        let writing = session.writing.begin();
        std::thread::spawn(move || {
            let _writing = writing;
            match clipper.save_clip() {
                Ok(path) => tracing::info!("clip enregistré : {}", path.display()),
                Err(e) => tracing::warn!("clip non enregistré : {e}"),
            }
        });
    } else if let Err(e) = clipper.mark() {
        tracing::warn!("repère non enregistré : {e}");
    }
}

fn used(dir: &Path) -> u64 {
    list(dir).iter().map(|r| r.bytes).sum()
}

fn status(app: &AppHandle, state: RecordingState) -> RecordingStatus {
    RecordingStatus {
        state,
        used_bytes: folder(app).map_or(0, |dir| used(&dir)),
        max_bytes: wanted(app).1,
    }
}

fn publish(app: &AppHandle, state: RecordingState) {
    let session = app.state::<Session>();
    {
        let mut last = session.state.lock().unwrap_or_else(|e| e.into_inner());
        if *last == state {
            return;
        }
        *last = state;
    }
    if let Err(e) = app.emit(EVENT, status(app, state)) {
        tracing::warn!("émission de {EVENT} impossible : {e}");
    }
}

/// Arrêt et dernier fichier finalisé, hors des fils asynchrones.
async fn stop(app: &AppHandle) {
    let session = app.state::<Session>();
    // Compté avant de retirer la capture : une fermeture ne passe pas entre les deux.
    let writing = session.writing.begin();
    let Some(recorder) = session.take() else {
        return;
    };
    let done = tauri::async_runtime::spawn_blocking(move || {
        let _writing = writing;
        recorder.stop();
    });
    if let Err(e) = done.await {
        tracing::warn!("arrêt de l'enregistrement : {e}");
    }
}

/// À la fermeture de l'application : finalise le fichier en cours et attend
/// ceux qui s'écrivent déjà, [`SHUTDOWN_WAIT`] au plus.
pub fn shutdown(app: &AppHandle) {
    let session = app.state::<Session>();
    session.closing.store(true, Ordering::SeqCst);
    if let Some(recorder) = session.take() {
        let writing = session.writing.begin();
        std::thread::spawn(move || {
            let _writing = writing;
            recorder.stop();
        });
    }
    if !session.writing.wait(SHUTDOWN_WAIT) {
        tracing::warn!("fermeture sans attendre la fin de l'enregistrement");
    }
}

pub fn spawn(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut gate = Gate::default();
        let mut cause = Cause::default();
        // Créé à la première partie enregistrable seulement.
        let mut client: Option<LiveGameClient> = None;
        loop {
            tokio::time::sleep(POLL).await;
            if app.state::<Session>().closing.load(Ordering::SeqCst) {
                continue;
            }
            let (enabled, max) = wanted(&app);
            // Réglage coupé et rien en cours : on ne touche à rien.
            if !enabled && app.state::<Session>().state() == RecordingState::Off {
                continue;
            }
            let in_game = game_running(&app.state::<Core>().state.borrow().phase);
            let capturing = app.state::<Session>().capturing();
            let dir = match folder(&app) {
                Ok(dir) => dir,
                Err(e) => {
                    tracing::warn!("dossier des vidéos introuvable : {e}");
                    continue;
                }
            };
            let block = (enabled && in_game)
                .then(|| disk_block(used(&dir), max, free_bytes(&dir)))
                .flatten();
            let mut clock_running = false;
            if enabled && in_game && block.is_none() && !capturing {
                if client.is_none() {
                    client = LiveGameClient::new()
                        .inspect_err(|e| tracing::warn!("enregistrement : {e}"))
                        .ok();
                }
                if let Some(client) = &client {
                    clock_running = client.game_time().await.is_some_and(|t| t >= 1.0);
                }
            }
            let (action, mut state) = gate.step(Tick {
                enabled,
                in_game,
                clock_running,
                block,
                capturing,
                broken: app.state::<Session>().broken(),
            });
            match action {
                Action::Start => {
                    let target = dir.clone();
                    let options = options(&app);
                    let started = tauri::async_runtime::spawn_blocking(move || {
                        Recorder::start(&target, options)
                    })
                    .await;
                    match started {
                        Ok(Ok(recorder)) => {
                            *app.state::<Session>()
                                .recorder
                                .lock()
                                .unwrap_or_else(|e| e.into_inner()) = Some(recorder);
                            let handle = app.clone();
                            let keys = Hotkeys::register(RECORDING, move |pressed| {
                                on_shortcut(&handle, pressed)
                            });
                            *app.state::<Session>()
                                .keys
                                .lock()
                                .unwrap_or_else(|e| e.into_inner()) = keys;
                            gate.started();
                            state = RecordingState::Recording;
                        }
                        Ok(Err(e)) => cause.keep(e),
                        Err(e) => cause.keep(e.to_string()),
                    }
                }
                Action::Stop => stop(&app).await,
                Action::Nothing => {}
            }
            if let Some(why) = cause.step(state, in_game) {
                tracing::warn!("enregistrement impossible : {why}");
            }
            publish(&app, state);
        }
    });
}

#[tauri::command]
pub async fn get_recording_status(app: AppHandle) -> RecordingStatus {
    let state = app.state::<Session>().state();
    status(&app, state)
}

#[tauri::command]
pub async fn list_recordings(app: AppHandle) -> Vec<Recording> {
    folder(&app).map_or_else(|_| Vec::new(), |dir| list(&dir))
}

/// Ouvre le dossier dans l'Explorateur (le crée : c'est une demande).
#[tauri::command]
pub async fn open_recordings_folder(app: AppHandle) -> Result<(), CommandError> {
    let dir = folder(&app)?;
    std::fs::create_dir_all(&dir)?;
    std::process::Command::new("explorer").arg(&dir).spawn()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use RecordingState::{Failed, Recording, Waiting};

    #[test]
    fn the_last_cause_is_told_once_when_recording_is_given_up() {
        let mut cause = Cause::default();
        cause.keep("fenêtre introuvable".into());
        assert_eq!(cause.step(Waiting, true), None, "still trying");
        cause.keep("encodeur refusé".into());
        assert_eq!(cause.step(Failed, true).as_deref(), Some("encodeur refusé"));
        cause.keep("encore".into());
        assert_eq!(cause.step(Failed, true), None);
        assert_eq!(cause.step(Waiting, false), None, "once per game");
        // La partie suivante a la sienne.
        cause.keep("disque".into());
        assert_eq!(cause.step(Failed, true).as_deref(), Some("disque"));
    }

    #[test]
    fn a_game_left_before_giving_up_tells_its_cause_and_a_success_forgets_it() {
        let mut cause = Cause::default();
        cause.keep("fenêtre introuvable".into());
        assert_eq!(
            cause.step(Waiting, false).as_deref(),
            Some("fenêtre introuvable")
        );
        cause.keep("pas encore prête".into());
        assert_eq!(cause.step(Recording, true), None);
        assert_eq!(cause.step(Waiting, false), None);
    }
}
