//! Recording exists on Windows only; elsewhere nothing starts.

use std::path::Path;

pub fn free_bytes(_dir: &Path) -> Option<u64> {
    None
}

pub struct Recorder(());

impl Recorder {
    pub fn start(_dir: &Path, _options: crate::Options) -> Result<Recorder, String> {
        Err("enregistrement indisponible sur ce système".to_string())
    }

    pub fn alive(&self) -> bool {
        false
    }

    pub fn broken(&self) -> bool {
        false
    }

    pub fn stop(self) {}

    pub fn clipper(&self) -> Option<Clipper> {
        None
    }
}

/// Clips and marks of a running capture.
pub struct Clipper;

impl Clipper {
    pub fn save_clip(&self) -> Result<std::path::PathBuf, String> {
        Err("enregistrement indisponible sur ce système".to_string())
    }

    pub fn mark(&self) -> std::io::Result<()> {
        Ok(())
    }
}

/// No global shortcut outside Windows.
pub struct Hotkeys;

/// Comme sous Windows : le relâcher a un effet, les appelants le font exprès.
impl Drop for Hotkeys {
    fn drop(&mut self) {}
}

impl Hotkeys {
    pub fn register(
        _shortcuts: &'static [crate::Shortcut],
        _on_press: impl Fn(usize) + Send + 'static,
    ) -> Option<Hotkeys> {
        None
    }
}

/// No game window to find.
pub fn game_window_center() -> Option<(i32, i32)> {
    None
}
