//! Personal notes on players: `notes.json` in the app config directory.
//!
//! Local only: nothing here talks to the network, and note texts are never
//! logged. Notes are keyed by puuid, so bots (empty puuid) cannot have one;
//! the UI also hides notes for players whose name is masked.

use hpl_shared::PlayerNote;
use std::collections::BTreeMap;
use std::io::{ErrorKind, Read, Write};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

const FILE: &str = "notes.json";
/// Where an unreadable file is moved before the first write replaces it.
const CORRUPT_FILE: &str = "notes.corrupt.json";
/// Longest note, in characters.
pub const MAX_NOTE_CHARS: usize = 500;
/// Most players with a note.
pub const MAX_NOTES: usize = 500;
/// A bigger file cannot come from HPL (the bounds above give about 1 MiB).
const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_PUUID_LEN: usize = 128;

type Notes = BTreeMap<String, PlayerNote>;

#[derive(thiserror::Error, Debug)]
pub enum NoteError {
    #[error("joueur sans identifiant : pas de note possible")]
    InvalidPlayer,
    #[error("note trop longue")]
    TooLong,
    #[error("nombre maximal de notes atteint")]
    Full,
    #[error("lecture ou écriture des notes impossible : {0}")]
    Io(#[from] std::io::Error),
}

impl NoteError {
    /// Stable code handed to the UI.
    pub fn code(&self) -> &'static str {
        match self {
            NoteError::InvalidPlayer => "invalid_player",
            NoteError::TooLong => "too_long",
            NoteError::Full => "full",
            NoteError::Io(_) => "io",
        }
    }
}

enum Content {
    Notes(Notes),
    Corrupt,
}

pub struct NoteStore {
    dir: PathBuf,
    /// Serializes read-modify-write cycles.
    lock: Mutex<()>,
}

impl NoteStore {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            lock: Mutex::new(()),
        }
    }

    /// The note on this player, if any.
    pub fn get(&self, puuid: &str) -> Result<Option<PlayerNote>, NoteError> {
        check_puuid(puuid)?;
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        Ok(match self.read()? {
            Content::Notes(mut notes) => notes.remove(puuid),
            Content::Corrupt => None,
        })
    }

    /// Writes the note on this player; a blank text removes it. Returns what
    /// is now stored.
    pub fn set(&self, puuid: &str, text: &str) -> Result<Option<PlayerNote>, NoteError> {
        check_puuid(puuid)?;
        let text = clean(text);
        if text.chars().count() > MAX_NOTE_CHARS {
            return Err(NoteError::TooLong);
        }
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        // A read error (locked file, rights) stops here: never overwrite
        // notes that could not be read.
        let (mut notes, corrupt) = match self.read()? {
            Content::Notes(n) => (n, false),
            Content::Corrupt => (Notes::new(), true),
        };
        let note = if text.is_empty() {
            if notes.remove(puuid).is_none() {
                return Ok(None);
            }
            None
        } else {
            if !notes.contains_key(puuid) && notes.len() >= MAX_NOTES {
                return Err(NoteError::Full);
            }
            let note = PlayerNote {
                text,
                updated_at_ms: now_ms(),
            };
            notes.insert(puuid.to_string(), note.clone());
            Some(note)
        };
        if corrupt {
            std::fs::rename(self.dir.join(FILE), self.dir.join(CORRUPT_FILE))?;
        }
        self.write(&notes)?;
        Ok(note)
    }

    fn read(&self) -> Result<Content, NoteError> {
        let file = match std::fs::File::open(self.dir.join(FILE)) {
            Ok(f) => f,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Content::Notes(Notes::new())),
            Err(e) => return Err(e.into()),
        };
        let mut bytes = Vec::new();
        file.take(MAX_FILE_BYTES + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > MAX_FILE_BYTES {
            tracing::warn!("{FILE} trop gros, ignoré");
            return Ok(Content::Corrupt);
        }
        Ok(match serde_json::from_slice(&bytes) {
            Ok(notes) => Content::Notes(notes),
            Err(e) => {
                // Position only: the message could quote a note.
                tracing::warn!("{FILE} invalide (ligne {}), ignoré", e.line());
                Content::Corrupt
            }
        })
    }

    /// Temporary file then rename, so `notes.json` is never left truncated.
    fn write(&self, notes: &Notes) -> Result<(), NoteError> {
        std::fs::create_dir_all(&self.dir)?;
        let json = serde_json::to_vec_pretty(notes).map_err(std::io::Error::from)?;
        let tmp = self.dir.join(format!("{FILE}.tmp"));
        let mut file = std::fs::File::create(&tmp)?;
        file.write_all(&json)?;
        file.sync_all()?;
        drop(file);
        std::fs::rename(&tmp, self.dir.join(FILE))?;
        Ok(())
    }
}

/// Puuids are URL-safe tokens; a bot has an empty one.
fn check_puuid(puuid: &str) -> Result<(), NoteError> {
    let ok = !puuid.is_empty()
        && puuid.len() <= MAX_PUUID_LEN
        && puuid
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if ok {
        Ok(())
    } else {
        Err(NoteError::InvalidPlayer)
    }
}

/// Trims and drops control characters other than line breaks.
fn clean(text: &str) -> String {
    text.chars()
        .filter(|c| *c == '\n' || !c.is_control())
        .collect::<String>()
        .trim()
        .to_string()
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
            Dir(std::env::temp_dir().join(format!("hpl-notes-{}", uuid::Uuid::new_v4())))
        }
        fn store(&self) -> NoteStore {
            NoteStore::new(self.0.clone())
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

    fn text(note: Option<PlayerNote>) -> Option<String> {
        note.map(|n| n.text)
    }

    #[test]
    fn a_note_survives_a_restart_and_can_be_edited_and_removed() {
        let dir = Dir::new();
        assert_eq!(dir.store().get("p-1").unwrap(), None);
        dir.store()
            .set("p-1", "  joue agressif\n\u{7}tôt  ")
            .unwrap();
        assert_eq!(
            text(dir.store().get("p-1").unwrap()).as_deref(),
            Some("joue agressif\ntôt")
        );
        dir.store().set("p-1", "calme").unwrap();
        assert_eq!(
            text(dir.store().get("p-1").unwrap()).as_deref(),
            Some("calme")
        );
        assert_eq!(dir.store().set("p-1", " \n ").unwrap(), None);
        assert_eq!(dir.store().get("p-1").unwrap(), None);
        assert!(!dir.0.join("notes.json.tmp").exists());
    }

    #[test]
    fn a_bot_or_a_bad_puuid_gets_no_note() {
        let dir = Dir::new();
        for puuid in ["", "a b", "../x", &"a".repeat(MAX_PUUID_LEN + 1)] {
            assert!(matches!(
                dir.store().set(puuid, "x"),
                Err(NoteError::InvalidPlayer)
            ));
            assert!(matches!(
                dir.store().get(puuid),
                Err(NoteError::InvalidPlayer)
            ));
        }
        assert!(!dir.0.exists(), "nothing written");
    }

    #[test]
    fn length_is_bounded_in_characters() {
        let dir = Dir::new();
        let store = dir.store();
        store.set("p", &"é".repeat(MAX_NOTE_CHARS)).unwrap();
        assert!(matches!(
            store.set("p", &"é".repeat(MAX_NOTE_CHARS + 1)),
            Err(NoteError::TooLong)
        ));
        assert_eq!(
            store.get("p").unwrap().unwrap().text.chars().count(),
            MAX_NOTE_CHARS
        );
    }

    #[test]
    fn count_is_bounded_but_existing_notes_stay_editable() {
        let dir = Dir::new();
        let full: Notes = (0..MAX_NOTES)
            .map(|i| {
                let note = PlayerNote {
                    text: "x".into(),
                    updated_at_ms: 1,
                };
                (format!("p{i}"), note)
            })
            .collect();
        dir.file(FILE, &serde_json::to_string(&full).unwrap());
        let store = dir.store();
        assert!(matches!(store.set("new", "y"), Err(NoteError::Full)));
        store.set("p0", "y").unwrap();
        store.set("p1", "").unwrap();
        store.set("new", "y").unwrap();
    }

    #[test]
    fn a_corrupt_file_reads_as_empty_and_is_kept_aside() {
        let dir = Dir::new();
        dir.file(FILE, "{ pas du json");
        let store = dir.store();
        assert_eq!(store.get("p").unwrap(), None);
        store.set("p", "neuve").unwrap();
        assert_eq!(text(store.get("p").unwrap()).as_deref(), Some("neuve"));
        assert_eq!(
            std::fs::read_to_string(dir.0.join(CORRUPT_FILE)).unwrap(),
            "{ pas du json"
        );
    }

    #[test]
    fn an_unreadable_file_is_never_overwritten() {
        let dir = Dir::new();
        // A directory in place of the file: reading fails, but not "not found".
        std::fs::create_dir_all(dir.0.join(FILE)).unwrap();
        let store = dir.store();
        assert!(matches!(store.get("p"), Err(NoteError::Io(_))));
        assert!(matches!(store.set("p", "x"), Err(NoteError::Io(_))));
        assert!(dir.0.join(FILE).is_dir());
    }
}
