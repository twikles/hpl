//! Recording of the game window to local files.
//!
//! This module is pure (names, disk limits, when to start and stop) and tested
//! anywhere; `capture` is Windows only. HPL never deletes a recording.

use std::path::Path;
use std::time::Duration;

use hpl_shared::{Recording, RecordingState};

#[cfg(windows)]
mod capture;
#[cfg(windows)]
pub use capture::{free_bytes, Recorder};
/// A global shortcut: Windows modifier bits (Alt 1, Ctrl 2) and virtual key.
#[derive(Debug, Clone, Copy)]
pub struct Shortcut {
    pub modifiers: u32,
    pub key: u32,
    pub label: &'static str,
}

/// Alt+B: lock or unlock the overlay.
pub const OVERLAY_LOCK: &[Shortcut] = &[Shortcut {
    modifiers: 1,
    key: 0x42,
    label: "Alt+B",
}];

#[cfg(windows)]
mod hotkeys;
#[cfg(windows)]
pub use hotkeys::Hotkeys;
#[cfg(windows)]
mod window;
#[cfg(windows)]
pub use window::focus_league_client;
#[cfg(not(windows))]
mod unsupported;
#[cfg(not(windows))]
pub use unsupported::{free_bytes, Hotkeys, Recorder};

/// Length of one file: a crash loses at most this much.
pub const SEGMENT: Duration = Duration::from_secs(5 * 60);
pub const FRAMES_PER_SECOND: u32 = 30;
pub const BITRATE: u32 = 8_000_000;
/// Free space always left on the disk.
pub const MIN_FREE_BYTES: u64 = 10 * GB;
pub const DEFAULT_MAX_GB: u32 = 20;
const GB: u64 = 1_000_000_000;
/// Ticks spent looking for the game window before giving up on a game.
pub const START_TRIES: u32 = 10;

/// Local date and time a recording started.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Stamp {
    pub year: u16,
    pub month: u16,
    pub day: u16,
    pub hour: u16,
    pub minute: u16,
    pub second: u16,
}

const PREFIX: &str = "HPL_";
const SUFFIX: &str = ".mp4";
/// One second in the 100 ns ticks of Windows.
const TICKS: i64 = 10_000_000;

pub fn file_name(stamp: Stamp, part: u32) -> String {
    let Stamp {
        year,
        month,
        day,
        hour,
        minute,
        second,
    } = stamp;
    format!(
        "{PREFIX}{year:04}-{month:02}-{day:02}_{hour:02}-{minute:02}-{second:02}_{part:03}{SUFFIX}"
    )
}

/// HPL's own files, newest first; anything else in the folder is ignored.
pub fn list(dir: &Path) -> Vec<Recording> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut found: Vec<Recording> = entries
        .filter_map(Result::ok)
        .filter_map(|e| {
            let name = e.file_name().into_string().ok()?;
            if !name.starts_with(PREFIX) || !name.ends_with(SUFFIX) {
                return None;
            }
            let meta = e.metadata().ok().filter(|m| m.is_file())?;
            let modified_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_millis() as u64);
            Some(Recording {
                name,
                bytes: meta.len(),
                modified_ms,
            })
        })
        .collect();
    // Names start with the date: their order is the recording order.
    found.sort_by(|a, b| b.name.cmp(&a.name));
    found
}

/// Bytes the recordings may take.
pub fn max_bytes(max_gb: u32) -> u64 {
    let gb = if max_gb == 0 { DEFAULT_MAX_GB } else { max_gb };
    u64::from(gb) * GB
}

/// Why nothing may be recorded now. `free` unknown counts as full.
pub fn disk_block(used: u64, max: u64, free: Option<u64>) -> Option<RecordingState> {
    if free.is_none_or(|f| f < MIN_FREE_BYTES) {
        Some(RecordingState::DiskLow)
    } else if used >= max {
        Some(RecordingState::Quota)
    } else {
        None
    }
}

/// H.264 wants even dimensions.
pub fn even(n: u32) -> u32 {
    n + n % 2
}

/// Keeps [`FRAMES_PER_SECOND`] of the frames Windows gives (100 ns ticks).
#[derive(Debug, Default)]
pub struct Throttle {
    next: Option<i64>,
}

impl Throttle {
    pub fn accept(&mut self, ticks: i64) -> bool {
        let interval = TICKS / i64::from(FRAMES_PER_SECOND);
        let next = self.next.unwrap_or(ticks);
        // A frame slightly early still counts: sources are not exact.
        if ticks < next - interval / 10 {
            return false;
        }
        // After a pause the pace restarts from this frame.
        let from = if ticks > next + interval { ticks } else { next };
        self.next = Some(from + interval);
        true
    }
}

/// A new file is due: the segment is full or the window changed size.
pub fn new_segment(elapsed_ticks: i64, size: (u32, u32), current: (u32, u32)) -> bool {
    size != current || elapsed_ticks >= SEGMENT.as_secs() as i64 * TICKS
}

#[derive(Debug, Clone, Copy)]
pub struct Tick {
    pub enabled: bool,
    pub in_game: bool,
    /// The game clock runs (the loading screen is over).
    pub clock_running: bool,
    /// From [`disk_block`].
    pub block: Option<RecordingState>,
    /// A capture is running and healthy.
    pub capturing: bool,
    /// The last capture stopped on an error, not because its window closed.
    pub broken: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Start,
    /// Also cleans up a capture that died.
    Stop,
    Nothing,
}

/// When to start and stop, one tick at a time.
#[derive(Debug, Default)]
pub struct Gate {
    started: bool,
    /// Given up until the game is left.
    failed: bool,
    tries: u32,
}

impl Gate {
    pub fn step(&mut self, tick: Tick) -> (Action, RecordingState) {
        let running = self.started || tick.capturing;
        let stop = if running {
            Action::Stop
        } else {
            Action::Nothing
        };
        if !tick.enabled || !tick.in_game {
            *self = Self::default();
            let state = if tick.enabled {
                RecordingState::Waiting
            } else {
                RecordingState::Off
            };
            return (stop, state);
        }
        if let Some(block) = tick.block {
            self.started = false;
            return (stop, block);
        }
        if tick.capturing {
            self.started = true;
            return (Action::Nothing, RecordingState::Recording);
        }
        if self.started {
            self.started = false;
            self.failed = tick.broken;
            let state = if tick.broken {
                RecordingState::Failed
            } else {
                RecordingState::Waiting
            };
            return (Action::Stop, state);
        }
        self.failed |= self.tries >= START_TRIES;
        if self.failed {
            return (Action::Nothing, RecordingState::Failed);
        }
        if !tick.clock_running {
            return (Action::Nothing, RecordingState::Waiting);
        }
        self.tries += 1;
        (Action::Start, RecordingState::Waiting)
    }

    /// The capture asked by [`Action::Start`] is running.
    pub fn started(&mut self) {
        self.started = true;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use RecordingState::{DiskLow, Failed, Off, Quota, Recording as Running, Waiting};

    const STAMP: Stamp = Stamp {
        year: 2026,
        month: 3,
        day: 7,
        hour: 9,
        minute: 5,
        second: 0,
    };

    #[test]
    fn files_are_named_by_date_and_part() {
        assert_eq!(file_name(STAMP, 1), "HPL_2026-03-07_09-05-00_001.mp4");
        assert_eq!(file_name(STAMP, 12), "HPL_2026-03-07_09-05-00_012.mp4");
    }

    #[test]
    fn only_hpl_files_are_listed_newest_first_and_none_is_touched() {
        let dir = tempfile::tempdir().unwrap();
        for name in [
            "HPL_2026-03-07_09-05-00_001.mp4",
            "HPL_2026-03-08_09-05-00_001.mp4",
            "vacances.mp4",
            "HPL_notes.txt",
        ] {
            std::fs::write(dir.path().join(name), b"1234").unwrap();
        }
        std::fs::create_dir(dir.path().join("HPL_dossier.mp4")).unwrap();
        let found = list(dir.path());
        let names: Vec<&str> = found.iter().map(|r| r.name.as_str()).collect();
        assert_eq!(
            names,
            [
                "HPL_2026-03-08_09-05-00_001.mp4",
                "HPL_2026-03-07_09-05-00_001.mp4"
            ]
        );
        assert!(found.iter().all(|r| r.bytes == 4 && r.modified_ms > 0));
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 5);
        // No folder yet: nothing, and it is not created.
        let missing = dir.path().join("absent");
        assert!(list(&missing).is_empty() && !missing.exists());
    }

    #[test]
    fn the_quota_and_the_free_space_both_block() {
        assert_eq!(max_bytes(0), 20_000_000_000);
        assert_eq!(max_bytes(5), 5_000_000_000);
        let max = max_bytes(5);
        assert_eq!(disk_block(max - 1, max, Some(MIN_FREE_BYTES)), None);
        assert_eq!(disk_block(max, max, Some(u64::MAX)), Some(Quota));
        assert_eq!(disk_block(0, max, Some(MIN_FREE_BYTES - 1)), Some(DiskLow));
        assert_eq!(disk_block(0, max, None), Some(DiskLow));
    }

    #[test]
    fn frames_are_kept_at_thirty_per_second() {
        let mut t = Throttle::default();
        // One second of a 144 frames per second source.
        let kept = (0..144).filter(|i| t.accept(1_000 + i * 69_444)).count();
        assert!((28..=30).contains(&kept), "{kept}");
        // A 30 per second source loses nothing.
        let mut t = Throttle::default();
        assert_eq!((0..30).filter(|i| t.accept(i * 333_333)).count(), 30);
    }

    #[test]
    fn a_segment_ends_after_five_minutes_or_on_a_new_size() {
        let five_min = 3_000_000_000;
        assert!(!new_segment(five_min - 1, (1920, 1080), (1920, 1080)));
        assert!(new_segment(five_min, (1920, 1080), (1920, 1080)));
        assert!(new_segment(0, (1280, 720), (1920, 1080)));
        assert_eq!((even(1920), even(1079)), (1920, 1080));
    }

    fn tick() -> Tick {
        Tick {
            enabled: true,
            in_game: true,
            clock_running: true,
            block: None,
            capturing: false,
            broken: false,
        }
    }

    fn running() -> Tick {
        Tick {
            capturing: true,
            ..tick()
        }
    }

    #[test]
    fn records_from_the_first_second_of_the_game_to_its_end() {
        let mut gate = Gate::default();
        let loading = Tick {
            clock_running: false,
            ..tick()
        };
        assert_eq!(gate.step(loading), (Action::Nothing, Waiting));
        assert_eq!(gate.step(tick()).0, Action::Start);
        gate.started();
        // The clock no longer matters once recording.
        let blind = Tick {
            clock_running: false,
            ..running()
        };
        assert_eq!(gate.step(blind), (Action::Nothing, Running));
        let over = Tick {
            in_game: false,
            ..running()
        };
        assert_eq!(gate.step(over), (Action::Stop, Waiting));
        assert_eq!(gate.step(tick()).0, Action::Start);
    }

    #[test]
    fn nothing_happens_while_disabled_and_disabling_stops() {
        let off = Tick {
            enabled: false,
            ..tick()
        };
        assert_eq!(Gate::default().step(off), (Action::Nothing, Off));
        let off = Tick {
            enabled: false,
            ..running()
        };
        assert_eq!(Gate::default().step(off), (Action::Stop, Off));
    }

    #[test]
    fn a_full_disk_stops_and_prevents_recording() {
        let mut gate = Gate::default();
        for block in [Quota, DiskLow] {
            let full = Tick {
                block: Some(block),
                ..tick()
            };
            assert_eq!(gate.step(full), (Action::Nothing, block));
            let full = Tick {
                block: Some(block),
                ..running()
            };
            assert_eq!(gate.step(full), (Action::Stop, block));
        }
    }

    #[test]
    fn a_closed_game_window_is_not_a_failure() {
        let mut gate = Gate::default();
        gate.step(tick());
        gate.started();
        // Closed at the end of the game, or before a relaunch.
        let gone = Tick {
            clock_running: false,
            ..tick()
        };
        assert_eq!(gate.step(gone), (Action::Stop, Waiting));
        assert_eq!(gate.step(tick()).0, Action::Start);
    }

    #[test]
    fn a_capture_that_dies_or_never_starts_is_given_up_for_that_game() {
        let mut gate = Gate::default();
        gate.step(tick());
        gate.started();
        // It broke: cleaned up once, not restarted.
        let broken = Tick {
            broken: true,
            ..tick()
        };
        assert_eq!(gate.step(broken), (Action::Stop, Failed));
        assert_eq!(gate.step(tick()), (Action::Nothing, Failed));
        // Window never found: a few tries, then no more.
        let mut gate = Gate::default();
        let tries = (0..50)
            .filter(|_| gate.step(tick()).0 == Action::Start)
            .count();
        assert_eq!(tries, START_TRIES as usize);
        assert_eq!(gate.step(tick()), (Action::Nothing, Failed));
        let over = Tick {
            in_game: false,
            ..tick()
        };
        assert_eq!(gate.step(over).1, Waiting);
        assert_eq!(gate.step(tick()).0, Action::Start);
    }
}
