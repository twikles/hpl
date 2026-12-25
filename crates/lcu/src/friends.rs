//! Followed friends, kept on this PC in `friends.json` next to the settings
//! (never sent to the server). Capped at [`MAX_FRIENDS`]; every write goes
//! through a temporary file then a rename.

use hpl_shared::{Friend, Region, RiotId, MAX_FRIENDS};
use std::io::{ErrorKind, Read, Write};
use std::path::PathBuf;
use std::sync::{Mutex, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

const FILE: &str = "friends.json";
/// Far above what 20 friends take.
const MAX_FILE_BYTES: u64 = 64 * 1024;
const MAX_PUUID_LEN: usize = 100;
const MAX_BACKUPS: u32 = 5;

#[derive(thiserror::Error, Debug)]
pub enum FriendError {
    #[error("joueur invalide")]
    InvalidPlayer,
    #[error("liste d'amis pleine")]
    Full,
    #[error("liste d'amis illisible")]
    Corrupt,
    #[error("accès à la liste d'amis impossible : {0}")]
    Io(#[from] std::io::Error),
}

impl FriendError {
    /// Stable code for the UI.
    pub fn code(&self) -> &'static str {
        match self {
            FriendError::InvalidPlayer => "invalid_player",
            FriendError::Full => "full",
            FriendError::Corrupt => "corrupt",
            FriendError::Io(_) => "io",
        }
    }
}

pub struct FriendStore {
    dir: PathBuf,
    /// Serialises read-modify-write cycles.
    lock: Mutex<()>,
}

impl FriendStore {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            lock: Mutex::new(()),
        }
    }

    /// Friends in the order they were added.
    pub fn list(&self) -> Result<Vec<Friend>, FriendError> {
        let _guard = self.lock.lock().unwrap_or_else(PoisonError::into_inner);
        self.read()?.ok_or(FriendError::Corrupt)
    }

    /// Follows a player; adding a known puuid only refreshes its name, icon and
    /// region (a `None` region keeps the known one).
    pub fn add(
        &self,
        puuid: &str,
        riot_id: RiotId,
        profile_icon_id: u32,
        region: Option<Region>,
    ) -> Result<Vec<Friend>, FriendError> {
        check_puuid(puuid)?;
        let _guard = self.lock.lock().unwrap_or_else(PoisonError::into_inner);
        let mut friends = match self.read()? {
            Some(friends) => friends,
            None => {
                // Never lose what is there: keep the unreadable file aside.
                std::fs::copy(self.dir.join(FILE), self.backup_path()?)?;
                Vec::new()
            }
        };
        if let Some(f) = friends.iter_mut().find(|f| f.puuid == puuid) {
            f.riot_id = riot_id;
            f.profile_icon_id = profile_icon_id;
            f.region = region.or(f.region);
        } else if friends.len() >= MAX_FRIENDS {
            return Err(FriendError::Full);
        } else {
            friends.push(Friend {
                puuid: puuid.to_string(),
                riot_id,
                profile_icon_id,
                added_at_ms: now_ms(),
                region,
            });
        }
        self.write(&friends)?;
        Ok(friends)
    }

    pub fn remove(&self, puuid: &str) -> Result<Vec<Friend>, FriendError> {
        check_puuid(puuid)?;
        let _guard = self.lock.lock().unwrap_or_else(PoisonError::into_inner);
        let mut friends = self.read()?.ok_or(FriendError::Corrupt)?;
        let before = friends.len();
        friends.retain(|f| f.puuid != puuid);
        if friends.len() != before {
            self.write(&friends)?;
        }
        Ok(friends)
    }

    /// First backup name not taken yet, else the oldest one (rotation).
    fn backup_path(&self) -> Result<PathBuf, FriendError> {
        let name = |n| self.dir.join(format!("friends.corrupt-{n}.json"));
        let mut oldest: Option<(SystemTime, PathBuf)> = None;
        for n in 1..=MAX_BACKUPS {
            let path = name(n);
            if !path.try_exists()? {
                return Ok(path);
            }
            let at = std::fs::metadata(&path)?.modified()?;
            if oldest.as_ref().is_none_or(|(t, _)| at < *t) {
                oldest = Some((at, path));
            }
        }
        Ok(oldest.map_or_else(|| name(1), |(_, path)| path))
    }

    /// `None`: the file exists but cannot be understood.
    fn read(&self) -> Result<Option<Vec<Friend>>, FriendError> {
        let file = match std::fs::File::open(self.dir.join(FILE)) {
            Ok(f) => f,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Some(Vec::new())),
            Err(e) => return Err(e.into()),
        };
        let mut bytes = Vec::new();
        file.take(MAX_FILE_BYTES + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > MAX_FILE_BYTES {
            tracing::warn!("{FILE} trop gros, ignoré");
            return Ok(None);
        }
        // Some Windows editors add a byte order mark.
        let json = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes);
        match serde_json::from_slice::<Vec<Friend>>(json) {
            Ok(mut friends) => {
                // A hand-edited file never raises the cap (it bounds Riot calls).
                friends.truncate(MAX_FRIENDS);
                Ok(Some(friends))
            }
            Err(e) => {
                tracing::warn!("{FILE} invalide (ligne {}), ignoré", e.line());
                Ok(None)
            }
        }
    }

    /// Temporary file then rename, so `friends.json` is never left truncated.
    fn write(&self, friends: &[Friend]) -> Result<(), FriendError> {
        std::fs::create_dir_all(&self.dir)?;
        let json = serde_json::to_vec_pretty(friends).map_err(std::io::Error::from)?;
        let tmp = self.dir.join(format!("{FILE}.tmp"));
        let mut file = std::fs::File::create(&tmp)?;
        file.write_all(&json)?;
        file.sync_all()?;
        drop(file);
        std::fs::rename(&tmp, self.dir.join(FILE))?;
        Ok(())
    }
}

/// Puuids are URL-safe tokens.
fn check_puuid(puuid: &str) -> Result<(), FriendError> {
    let ok = !puuid.is_empty()
        && puuid.len() <= MAX_PUUID_LEN
        && puuid
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if ok {
        Ok(())
    } else {
        Err(FriendError::InvalidPlayer)
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Own temporary directory, removed on drop.
    struct Dir(PathBuf);

    impl Dir {
        fn new() -> Self {
            Dir(std::env::temp_dir().join(format!("hpl-friends-{}", uuid::Uuid::new_v4())))
        }
        fn store(&self) -> FriendStore {
            FriendStore::new(self.0.clone())
        }
        fn file(&self, name: &str, content: &str) {
            std::fs::create_dir_all(&self.0).unwrap();
            std::fs::write(self.0.join(name), content).unwrap();
        }
    }

    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn id(name: &str) -> RiotId {
        RiotId::parse(&format!("{name}#EUW")).unwrap()
    }

    fn names(list: &[Friend]) -> Vec<&str> {
        list.iter().map(|f| f.riot_id.game_name.as_str()).collect()
    }

    #[test]
    fn friends_survive_a_restart_and_can_be_removed() {
        let dir = Dir::new();
        assert!(dir.store().list().unwrap().is_empty());
        dir.store().add("p-1", id("Ahri Fan"), 7, None).unwrap();
        dir.store().add("p-2", id("Zed Main"), 8, None).unwrap();
        let list = dir.store().list().unwrap();
        assert_eq!(names(&list), ["Ahri Fan", "Zed Main"]);
        assert_eq!(
            (list[0].puuid.as_str(), list[0].profile_icon_id),
            ("p-1", 7)
        );
        assert!(list[0].added_at_ms > 0);
        assert_eq!(names(&dir.store().remove("p-1").unwrap()), ["Zed Main"]);
        assert_eq!(names(&dir.store().list().unwrap()), ["Zed Main"]);
        assert!(!dir.0.join("friends.json.tmp").exists());
    }

    #[test]
    fn adding_twice_refreshes_the_entry_instead_of_duplicating() {
        let dir = Dir::new();
        dir.store().add("p-1", id("Ancien"), 1, None).unwrap();
        let first = dir.store().list().unwrap()[0].added_at_ms;
        let list = dir.store().add("p-1", id("Nouveau"), 2, None).unwrap();
        assert_eq!(names(&list), ["Nouveau"]);
        assert_eq!((list[0].profile_icon_id, list[0].added_at_ms), (2, first));
    }

    #[test]
    fn the_region_is_kept_and_an_older_list_has_none() {
        let dir = Dir::new();
        dir.file(
            "friends.json",
            r#"[{"puuid":"p-old","riotId":{"gameName":"Ancien","tagLine":"EUW"}}]"#,
        );
        assert_eq!(dir.store().list().unwrap()[0].region, None);
        dir.store()
            .add("p-1", id("Faker"), 1, Some(Region::Kr))
            .unwrap();
        let list = dir.store().add("p-1", id("Faker"), 2, None).unwrap();
        assert_eq!(list[1].region, Some(Region::Kr));
    }

    #[test]
    fn the_list_is_capped_at_twenty() {
        let dir = Dir::new();
        for i in 0..MAX_FRIENDS {
            dir.store()
                .add(&format!("p-{i}"), id("Joueur"), 0, None)
                .unwrap();
        }
        let err = dir
            .store()
            .add("p-more", id("Joueur"), 0, None)
            .unwrap_err();
        assert_eq!(err.code(), "full");
        assert_eq!(dir.store().list().unwrap().len(), MAX_FRIENDS);
        // An existing friend can still be refreshed when the list is full.
        dir.store().add("p-0", id("Joueur"), 9, None).unwrap();
    }

    #[test]
    fn a_bad_puuid_is_refused() {
        let dir = Dir::new();
        for bad in ["", "a/b", "..", &"a".repeat(101)] {
            let err = dir.store().add(bad, id("Joueur"), 0, None).unwrap_err();
            assert_eq!(err.code(), "invalid_player", "{bad:?}");
        }
        assert!(!dir.0.join("friends.json").exists());
    }

    #[test]
    fn an_unreadable_file_is_reported_then_kept_aside_on_the_next_write() {
        let dir = Dir::new();
        dir.file("friends.json", "pas du json");
        assert_eq!(dir.store().list().unwrap_err().code(), "corrupt");
        assert_eq!(dir.store().remove("p-1").unwrap_err().code(), "corrupt");
        let list = dir.store().add("p-1", id("Joueur"), 0, None).unwrap();
        assert_eq!(list.len(), 1);
        let kept = std::fs::read_to_string(dir.0.join("friends.corrupt-1.json")).unwrap();
        assert_eq!(kept, "pas du json");
    }

    #[test]
    fn adding_still_works_after_five_corrupt_backups() {
        let dir = Dir::new();
        for n in 0..7 {
            dir.file("friends.json", &format!("pas du json {n}"));
            let list = dir.store().add("p-1", id("Joueur"), 0, None).unwrap();
            assert_eq!(list.len(), 1, "tour {n}");
        }
        let backups: Vec<String> = (1..=5)
            .map(|n| {
                std::fs::read_to_string(dir.0.join(format!("friends.corrupt-{n}.json"))).unwrap()
            })
            .collect();
        assert!(backups.iter().any(|b| b == "pas du json 6"), "{backups:?}");
        assert!(!dir.0.join("friends.corrupt-6.json").exists());
    }
}
