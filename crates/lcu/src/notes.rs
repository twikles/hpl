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
/// Unreadable content is kept as `notes.corrupt-N.json`; no backup is ever
/// overwritten.
const MAX_BACKUPS: u32 = 1000;
/// Longest note, in UTF-16 units: what a `textarea` `maxLength` counts.
pub const MAX_NOTE_UNITS: usize = 500;
/// Most players with a note.
pub const MAX_NOTES: usize = 500;
/// A bigger file cannot come from HPL (the bounds above give about 1 MiB).
const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_PUUID_LEN: usize = 128;

/// Entries stay raw: one that cannot be read does not hide the others, and is
/// written back untouched.
type Notes = BTreeMap<String, serde_json::Value>;

#[derive(thiserror::Error, Debug)]
pub enum NoteError {
    #[error("joueur sans identifiant : pas de note possible")]
    InvalidPlayer,
    #[error("note trop longue")]
    TooLong,
    #[error("nombre maximal de notes atteint")]
    Full,
    /// The stored note cannot be read: this is not "no note".
    #[error("notes illisibles")]
    Corrupt,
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
            NoteError::Corrupt => "corrupt",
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
        match self.read()? {
            Content::Notes(mut notes) => notes
                .remove(puuid)
                .map(|v| serde_json::from_value(v).map_err(|_| NoteError::Corrupt))
                .transpose(),
            Content::Corrupt => Err(NoteError::Corrupt),
        }
    }

    /// Writes the note on this player; a blank text removes it. Returns what
    /// is now stored.
    pub fn set(&self, puuid: &str, text: &str) -> Result<Option<PlayerNote>, NoteError> {
        check_puuid(puuid)?;
        let text = clean(text);
        if text.encode_utf16().count() > MAX_NOTE_UNITS {
            return Err(NoteError::TooLong);
        }
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        // A read error (locked file, rights) stops here: never overwrite
        // notes that could not be read.
        let (mut notes, corrupt) = match self.read()? {
            Content::Notes(n) => (n, false),
            Content::Corrupt => (Notes::new(), true),
        };
        // The entry about to be replaced or removed cannot be read.
        let bad_entry = notes
            .get(puuid)
            .is_some_and(|v| serde_json::from_value::<PlayerNote>(v.clone()).is_err());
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
            let value = serde_json::to_value(&note).map_err(std::io::Error::from)?;
            notes.insert(puuid.to_string(), value);
            Some(note)
        };
        if corrupt {
            std::fs::rename(self.dir.join(FILE), self.backup_path()?)?;
        } else if bad_entry {
            std::fs::copy(self.dir.join(FILE), self.backup_path()?)?;
        }
        self.write(&notes)?;
        Ok(note)
    }

    /// First backup name not taken yet.
    fn backup_path(&self) -> Result<PathBuf, NoteError> {
        for n in 1..=MAX_BACKUPS {
            let path = self.dir.join(format!("notes.corrupt-{n}.json"));
            if !path.try_exists()? {
                return Ok(path);
            }
        }
        Err(std::io::Error::other("trop de sauvegardes de notes illisibles").into())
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
        // Some Windows editors add a byte order mark.
        let json = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes);
        Ok(match serde_json::from_slice(json) {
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

/// Trims and drops control characters other than line breaks and tabs.
fn clean(text: &str) -> String {
    text.chars()
        .filter(|c| matches!(c, '\n' | '\t') || !c.is_control())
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
            .set("p-1", "  joue agressif\r\n\u{7}\ttôt  ")
            .unwrap();
        assert_eq!(
            text(dir.store().get("p-1").unwrap()).as_deref(),
            Some("joue agressif\n\ttôt")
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
    fn length_is_bounded_in_utf16_units_like_the_ui() {
        let dir = Dir::new();
        let store = dir.store();
        store.set("p", &"é".repeat(MAX_NOTE_UNITS)).unwrap();
        // An emoji outside the BMP counts for two.
        store.set("p", &"🎯".repeat(MAX_NOTE_UNITS / 2)).unwrap();
        for long in [
            "é".repeat(MAX_NOTE_UNITS + 1),
            "🎯".repeat(MAX_NOTE_UNITS / 2 + 1),
        ] {
            assert!(matches!(store.set("p", &long), Err(NoteError::TooLong)));
        }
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
                (format!("p{i}"), serde_json::to_value(note).unwrap())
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
    fn a_corrupt_file_is_not_no_note_and_every_backup_is_kept() {
        let dir = Dir::new();
        let store = dir.store();
        for (n, bad) in [(1, "{ pas du json"), (2, "[encore")] {
            dir.file(FILE, bad);
            assert!(matches!(store.get("p"), Err(NoteError::Corrupt)));
            assert_eq!(store.set("p", "").unwrap(), None);
            store.set("p", "neuve").unwrap();
            assert_eq!(text(store.get("p").unwrap()).as_deref(), Some("neuve"));
            let backup = dir.0.join(format!("notes.corrupt-{n}.json"));
            assert_eq!(std::fs::read_to_string(backup).unwrap(), bad);
        }
        assert!(dir.0.join("notes.corrupt-1.json").exists());
    }

    #[test]
    fn one_bad_entry_or_a_bom_does_not_lose_the_other_notes() {
        let dir = Dir::new();
        let content = "\u{feff}{\"ok\":{\"text\":\"a\",\"updatedAtMs\":1},\"bad\":{\"text\":5}}";
        dir.file(FILE, content);
        let store = dir.store();
        assert_eq!(text(store.get("ok").unwrap()).as_deref(), Some("a"));
        assert!(matches!(store.get("bad"), Err(NoteError::Corrupt)));
        // Writing another note keeps the unreadable entry as it was.
        store.set("new", "b").unwrap();
        assert!(matches!(store.get("bad"), Err(NoteError::Corrupt)));
        assert!(!dir.0.join("notes.corrupt-1.json").exists());
        // Replacing it keeps a copy of the file first.
        store.set("bad", "c").unwrap();
        assert_eq!(text(store.get("bad").unwrap()).as_deref(), Some("c"));
        assert_eq!(text(store.get("ok").unwrap()).as_deref(), Some("a"));
        let backup = std::fs::read_to_string(dir.0.join("notes.corrupt-1.json")).unwrap();
        assert!(backup.contains("\"text\": 5"), "{backup}");
    }

    #[test]
    fn concurrent_writes_lose_nothing() {
        let dir = Dir::new();
        let store = dir.store();
        let start = std::sync::Barrier::new(8);
        std::thread::scope(|scope| {
            for t in 0..8 {
                let (store, start) = (&store, &start);
                scope.spawn(move || {
                    start.wait();
                    for i in 0..10 {
                        store.set(&format!("p{t}-{i}"), "x").unwrap();
                    }
                });
            }
        });
        for t in 0..8 {
            for i in 0..10 {
                assert!(
                    store.get(&format!("p{t}-{i}")).unwrap().is_some(),
                    "{t}-{i}"
                );
            }
        }
    }

    #[test]
    fn a_write_replaces_the_file_instead_of_rewriting_it() {
        let dir = Dir::new();
        let store = dir.store();
        store.set("p", "avant").unwrap();
        // A second name for the same file: an in-place write would change it too.
        let witness = dir.0.join("witness");
        std::fs::hard_link(dir.0.join(FILE), &witness).unwrap();
        let before = std::fs::read_to_string(&witness).unwrap();
        store.set("p", "après").unwrap();
        assert_eq!(std::fs::read_to_string(&witness).unwrap(), before);
        assert_eq!(text(store.get("p").unwrap()).as_deref(), Some("après"));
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
