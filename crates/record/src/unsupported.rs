//! Recording exists on Windows only; elsewhere nothing starts.

use std::path::Path;

pub fn free_bytes(_dir: &Path) -> Option<u64> {
    None
}

pub struct Recorder(());

impl Recorder {
    pub fn start(_dir: &Path) -> Result<Recorder, String> {
        Err("enregistrement indisponible sur ce système".to_string())
    }

    pub fn alive(&self) -> bool {
        false
    }

    pub fn broken(&self) -> bool {
        false
    }

    pub fn stop(self) {}
}

/// No global shortcut outside Windows.
pub struct Hotkeys;

impl Hotkeys {
    pub fn register(
        _shortcuts: &'static [crate::Shortcut],
        _on_press: impl Fn(usize) + Send + 'static,
    ) -> Option<Hotkeys> {
        None
    }
}
