//! Mises à jour : quand chercher, télécharger, prévenir et installer. La coque
//! Tauri ne fait qu'appliquer ces décisions.
//!
//! La version trouvée est téléchargée en arrière-plan, puis installée à la
//! fermeture ou au lancement suivant, jamais pendant une partie.

use crate::LcuCredentials;
use hpl_shared::{GameflowPhase, UpdateMode};
use serde::{Deserialize, Serialize};
use std::future::Future;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// Entre deux vérifications, appli ouverte.
pub const CHECK_EVERY_MS: u64 = 30 * 60_000;
/// Délai minimal entre deux vérifications au retour sur la fenêtre.
pub const FOCUS_EVERY_MS: u64 = 5 * 60_000;
/// Temps laissé au client pour être trouvé, puis pour dire sa phase.
pub const PROBE_TIMEOUT: Duration = Duration::from_secs(2);
/// Vérification d'une nouvelle version, au plus.
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);
/// Téléchargement de l'installateur, au plus : sans commune mesure avec la
/// vérification, sinon une connexion lente ne se mettrait plus jamais à jour.
pub const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(15 * 60);

/// Délai d'une vérification : celui demandé, sinon celui par défaut.
pub fn check_timeout(asked: Option<Duration>) -> Duration {
    asked.unwrap_or(CHECK_TIMEOUT)
}

/// De la partie trouvée à l'écran de fin : rien ne s'installe ni ne s'affiche.
/// Les phases non modélisées (`GameStart`, `Reconnect`...) comptent comme en jeu.
pub fn busy(phase: &GameflowPhase) -> bool {
    matches!(
        phase,
        GameflowPhase::ReadyCheck
            | GameflowPhase::ChampSelect
            | GameflowPhase::InProgress
            | GameflowPhase::Other(_)
    )
}

/// Installation demandée à la main : elle ferme HPL, donc pas pendant une
/// partie. `client` : réponse de [`client_busy`], au cas où l'état de l'appli
/// serait en retard.
pub fn install_blocked(phase: &GameflowPhase, client: bool) -> bool {
    busy(phase) || client
}

/// Ce que répond le client interrogé directement : `None` s'il n'y en a pas,
/// `Some(None)` s'il est là sans dire sa phase (une partie peut être en cours).
pub fn client_busy(answer: Option<Option<&str>>) -> bool {
    answer.is_some_and(|phase| phase.is_none_or(|p| busy(&GameflowPhase::from_lcu(p))))
}

/// Interroge le client avant une installation. Seule la réponse « pas de
/// client », arrivée à temps, ou une phase libre l'autorisent : une recherche
/// trop lente ne prouve pas qu'il n'y a pas de partie.
pub async fn client_may_be_in_game<F>(
    discover: impl Future<Output = Option<LcuCredentials>>,
    phase: impl FnOnce(LcuCredentials) -> F,
) -> bool
where
    F: Future<Output = Option<String>>,
{
    let Ok(found) = tokio::time::timeout(PROBE_TIMEOUT, discover).await else {
        return true;
    };
    let Some(creds) = found else {
        return false;
    };
    let answer = tokio::time::timeout(PROBE_TIMEOUT, phase(creds)).await;
    client_busy(Some(answer.ok().flatten().as_deref()))
}

fn parts(version: &str) -> Option<(u64, u64, u64)> {
    let mut n = version.split('.').map(|x| x.parse().ok());
    Some((n.next()??, n.next()??, n.next()??))
}

/// `a` plus récente que `b` ; une version illisible n'est jamais plus récente.
pub fn newer(a: &str, b: &str) -> bool {
    matches!((parts(a), parts(b)), (Some(a), Some(b)) if a > b)
}

/// Faut-il chercher une version ? `focus` : la fenêtre vient d'être rouverte.
pub fn check_due(last_ms: Option<u64>, now_ms: u64, focus: bool) -> bool {
    let every = if focus {
        FOCUS_EVERY_MS
    } else {
        CHECK_EVERY_MS
    };
    last_ms.is_none_or(|last| now_ms.saturating_sub(last) >= every)
}

#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct State {
    /// Version téléchargée, prête à installer.
    pending: Option<String>,
    /// Installation lancée, pas encore constatée.
    attempted: Option<String>,
    /// Installation qui n'a pas pris : plus jamais relancée toute seule.
    failed: Option<String>,
    /// Dernière version annoncée par une notification.
    notified: Option<String>,
}

/// Écrit à côté puis renomme : interrompue, l'écriture laisse l'ancien
/// fichier entier.
fn write_whole(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".tmp");
    let tmp = path.with_file_name(name);
    let mut file = std::fs::File::create(&tmp)?;
    file.write_all(bytes)?;
    // Sans quoi une coupure peut laisser un fichier vide après le renommage.
    file.sync_all()?;
    drop(file);
    std::fs::rename(&tmp, path)
}

/// Ce que HPL retient d'un lancement à l'autre, dans son dossier de réglages.
pub struct UpdateStore {
    dir: PathBuf,
}

impl UpdateStore {
    pub fn new(config_dir: PathBuf) -> Self {
        Self {
            dir: config_dir.join("update"),
        }
    }

    fn state(&self) -> State {
        std::fs::read(self.dir.join("state.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    }

    fn write(&self, state: &State) -> std::io::Result<()> {
        std::fs::create_dir_all(&self.dir)?;
        write_whole(&self.dir.join("state.json"), &serde_json::to_vec(state)?)
    }

    fn package(&self) -> PathBuf {
        self.dir.join("pending.bin")
    }

    /// Au lancement : constate si la dernière installation a pris et jette un
    /// téléchargement devenu inutile.
    pub fn settle(&self, current: &str) {
        let mut state = self.state();
        if let Some(tried) = state.attempted.take() {
            if newer(&tried, current) {
                state.failed = Some(tried);
                state.pending = None;
            }
        }
        if state.pending.as_deref().is_some_and(|v| !newer(v, current)) {
            state.pending = None;
        }
        if state.pending.is_none() {
            let _ = std::fs::remove_file(self.package());
        }
        if let Err(e) = self.write(&state) {
            tracing::warn!("état des mises à jour : {e}");
        }
    }

    /// Version téléchargée et plus récente que celle qui tourne.
    pub fn ready(&self, current: &str) -> Option<String> {
        let version = self.state().pending?;
        (newer(&version, current) && self.package().is_file()).then_some(version)
    }

    /// Version à installer sans rien demander (au lancement ou à la fermeture).
    pub fn auto_install(&self, mode: UpdateMode, current: &str, busy: bool) -> Option<String> {
        if mode != UpdateMode::Auto || busy {
            return None;
        }
        self.ready(current)
    }

    pub fn should_download(&self, found: &str, current: &str) -> bool {
        let state = self.state();
        newer(found, current)
            && state.failed.as_deref() != Some(found)
            && !(state.pending.as_deref() == Some(found) && self.package().is_file())
    }

    pub fn save_pending(&self, version: &str, package: &[u8]) -> std::io::Result<()> {
        std::fs::create_dir_all(&self.dir)?;
        write_whole(&self.package(), package)?;
        let mut state = self.state();
        state.pending = Some(version.into());
        self.write(&state)
    }

    pub fn pending_bytes(&self, version: &str) -> Option<Vec<u8>> {
        if self.state().pending.as_deref() != Some(version) {
            return None;
        }
        std::fs::read(self.package()).ok()
    }

    /// À écrire juste avant de lancer l'installateur : sans cette trace, une
    /// installation ratée serait retentée à chaque lancement.
    pub fn mark_attempt(&self, version: &str) -> std::io::Result<()> {
        let mut state = self.state();
        state.attempted = Some(version.into());
        self.write(&state)
    }

    /// `true` la première fois seulement pour cette version.
    pub fn first_notice(&self, version: &str) -> bool {
        let mut state = self.state();
        if state.notified.as_deref() == Some(version) {
            return false;
        }
        state.notified = Some(version.into());
        self.write(&state).is_ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use hpl_shared::{GameflowPhase as P, UpdateMode};

    /// Dossier propre à un test, retiré à la fin.
    struct Dir(PathBuf);
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn store() -> (Dir, UpdateStore) {
        let dir = Dir(std::env::temp_dir().join(format!("hpl-update-{}", uuid::Uuid::new_v4())));
        let s = UpdateStore::new(dir.0.join("cfg"));
        (dir, s)
    }

    #[test]
    fn nothing_happens_from_ready_check_to_the_end_of_the_game() {
        for p in [
            P::ReadyCheck,
            P::ChampSelect,
            P::InProgress,
            P::Other("GameStart".into()),
            P::Other("Reconnect".into()),
        ] {
            assert!(busy(&p), "{p:?}");
        }
        for p in [P::Idle, P::Lobby, P::Matchmaking, P::EndOfGame] {
            assert!(!busy(&p), "{p:?}");
        }
    }

    #[test]
    fn a_client_that_does_not_answer_may_be_in_a_game() {
        // Pas de client : rien à déranger.
        assert!(!client_busy(None));
        assert!(!client_busy(Some(Some("None"))));
        assert!(client_busy(Some(Some("InProgress"))));
        // Client là mais muet ou trop lent : on remet à plus tard.
        assert!(client_busy(Some(None)));
    }

    #[test]
    fn versions_compare_as_numbers() {
        assert!(newer("0.10.0", "0.9.9"));
        assert!(newer("1.0.0", "0.99.0"));
        assert!(!newer("0.59.0", "0.59.0"));
        assert!(!newer("abc", "0.1.0"));
    }

    #[test]
    fn checks_every_thirty_minutes_and_on_focus_after_five() {
        let min = 60_000;
        assert!(check_due(None, 0, false));
        assert!(!check_due(Some(0), 29 * min, false));
        assert!(check_due(Some(0), 30 * min, false));
        assert!(!check_due(Some(0), 4 * min, true));
        assert!(check_due(Some(0), 5 * min, true));
    }

    #[test]
    fn a_downloaded_update_installs_only_in_auto_mode_and_outside_a_game() {
        let (_tmp, s) = store();
        assert_eq!(s.ready("0.59.0"), None);
        s.save_pending("0.60.0", b"setup").unwrap();
        assert_eq!(s.ready("0.59.0"), Some("0.60.0".into()));
        assert_eq!(s.pending_bytes("0.60.0"), Some(b"setup".to_vec()));
        assert_eq!(s.pending_bytes("0.61.0"), None);
        assert_eq!(
            s.auto_install(UpdateMode::Auto, "0.59.0", false),
            Some("0.60.0".into())
        );
        assert_eq!(s.auto_install(UpdateMode::Auto, "0.59.0", true), None);
        assert_eq!(s.auto_install(UpdateMode::Ask, "0.59.0", false), None);
    }

    #[test]
    fn an_installation_that_did_not_take_is_never_retried_by_itself() {
        let (_tmp, s) = store();
        s.save_pending("0.60.0", b"setup").unwrap();
        s.mark_attempt("0.60.0").unwrap();
        // Relance : la version n'a pas changé.
        s.settle("0.59.0");
        assert_eq!(s.ready("0.59.0"), None);
        assert!(!s.should_download("0.60.0", "0.59.0"));
        // La suivante a sa chance.
        assert!(s.should_download("0.61.0", "0.59.0"));
    }

    #[test]
    fn a_successful_installation_clears_the_download() {
        let (_tmp, s) = store();
        s.save_pending("0.60.0", b"setup").unwrap();
        s.mark_attempt("0.60.0").unwrap();
        s.settle("0.60.0");
        assert_eq!(s.ready("0.60.0"), None);
        assert_eq!(s.pending_bytes("0.60.0"), None);
        assert!(!s.should_download("0.60.0", "0.60.0"));
    }

    #[test]
    fn a_pending_version_is_downloaded_once_and_announced_once() {
        let (_tmp, s) = store();
        assert!(s.should_download("0.60.0", "0.59.0"));
        s.save_pending("0.60.0", b"setup").unwrap();
        assert!(!s.should_download("0.60.0", "0.59.0"));
        assert!(s.first_notice("0.60.0"));
        assert!(!s.first_notice("0.60.0"));
        assert!(s.first_notice("0.61.0"));
    }
}

#[cfg(test)]
mod manual_tests {
    use super::*;

    #[test]
    fn a_manual_install_waits_for_the_end_of_the_game() {
        use GameflowPhase::{ChampSelect, Idle, InProgress, Lobby};
        for phase in [ChampSelect, InProgress] {
            assert!(install_blocked(&phase, false), "{phase:?}");
        }
        // The app may not have read the client yet: it is asked directly.
        assert!(install_blocked(&Idle, true));
        assert!(!install_blocked(&Idle, false));
        assert!(!install_blocked(&Lobby, false));
    }
}

#[cfg(test)]
mod safety_tests {
    use super::*;
    use std::future::{pending, ready};
    use std::time::Duration;

    fn creds() -> Option<LcuCredentials> {
        Some(LcuCredentials {
            port: 1,
            password: "p".into(),
        })
    }

    async fn says(phase: &str) -> Option<String> {
        Some(phase.to_string())
    }

    #[tokio::test(start_paused = true)]
    async fn a_client_not_found_in_time_counts_as_busy() {
        let slow = async {
            tokio::time::sleep(PROBE_TIMEOUT + Duration::from_millis(1)).await;
            None
        };
        assert!(client_may_be_in_game(slow, |_| says("None")).await);
    }

    #[tokio::test(start_paused = true)]
    async fn only_an_answer_that_there_is_no_client_lets_the_update_go() {
        let started = tokio::time::Instant::now();
        assert!(!client_may_be_in_game(ready(None), |_| says("InProgress")).await);
        assert_eq!(started.elapsed(), Duration::ZERO);
    }

    #[tokio::test(start_paused = true)]
    async fn a_found_client_is_believed_only_when_it_says_it_is_free() {
        assert!(!client_may_be_in_game(ready(creds()), |_| says("Lobby")).await);
        assert!(client_may_be_in_game(ready(creds()), |_| says("InProgress")).await);
        // Refus de répondre, puis silence.
        assert!(client_may_be_in_game(ready(creds()), |_| ready(None)).await);
        assert!(client_may_be_in_game(ready(creds()), |_| pending()).await);
    }

    #[test]
    fn a_download_gets_far_longer_than_a_check() {
        assert_eq!(check_timeout(None), Duration::from_secs(30));
        let short = Duration::from_secs(4);
        assert_eq!(check_timeout(Some(short)), short);
        assert_eq!(DOWNLOAD_TIMEOUT, Duration::from_secs(15 * 60));
    }

    /// Un dossier à la place du fichier temporaire : l'écriture échoue en route.
    fn block(dir: &std::path::Path, name: &str) {
        std::fs::create_dir_all(dir.join("update").join(name)).unwrap();
    }

    #[test]
    fn an_interrupted_state_write_leaves_the_old_state_readable() {
        let tmp = tempfile::tempdir().unwrap();
        let s = UpdateStore::new(tmp.path().into());
        s.save_pending("0.60.0", b"setup").unwrap();
        block(tmp.path(), "state.json.tmp");
        assert!(s.mark_attempt("0.60.0").is_err());
        assert_eq!(s.ready("0.59.0"), Some("0.60.0".into()));
    }

    #[test]
    fn an_interrupted_download_write_leaves_the_old_package_whole() {
        let tmp = tempfile::tempdir().unwrap();
        let s = UpdateStore::new(tmp.path().into());
        s.save_pending("0.60.0", b"setup").unwrap();
        block(tmp.path(), "pending.bin.tmp");
        assert!(s.save_pending("0.61.0", b"newer").is_err());
        assert_eq!(s.pending_bytes("0.60.0"), Some(b"setup".to_vec()));
    }
}
