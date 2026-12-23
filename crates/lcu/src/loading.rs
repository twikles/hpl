//! When the loading screen window opens and closes. Pure: the app applies it.
//! The game clock comes from the game's own Live Client Data API; nothing is
//! read from the game's memory and nothing is injected.

use std::time::{Duration, Instant};

use hpl_shared::GameflowPhase;

/// Longest the window stays open for one game.
pub const LOADING_MAX: Duration = Duration::from_secs(10 * 60);

#[derive(Debug, Clone, PartialEq)]
pub struct LoadingInput {
    /// The setting, off by default.
    pub enabled: bool,
    pub phase: GameflowPhase,
    pub queue_id: Option<u32>,
    /// Seconds of game time, `None` while the game does not answer.
    pub game_time: Option<f64>,
    pub window_exists: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LoadingAction {
    Open,
    Close,
    Nothing,
}

/// One decision per tick, remembered until the game is left.
#[derive(Debug, Default)]
pub struct LoadingGate {
    opened_at: Option<Instant>,
    /// Game started, window closed by the player or too old: not reopened.
    done: bool,
}

impl LoadingGate {
    pub fn step(&mut self, input: &LoadingInput, now: Instant) -> LoadingAction {
        let close = if input.window_exists {
            LoadingAction::Close
        } else {
            LoadingAction::Nothing
        };
        let loading = match &input.phase {
            GameflowPhase::InProgress => true,
            GameflowPhase::Other(phase) => phase == "GameStart",
            _ => false,
        };
        // Unknown or custom (0) queue: nothing is shown.
        if !input.enabled || !loading || input.queue_id.is_none_or(|q| q == 0) {
            *self = Self::default();
            return close;
        }
        // The clock stays at zero while the game loads.
        self.done |= input.game_time.is_some_and(|t| t >= 1.0);
        if let Some(at) = self.opened_at {
            self.done |= !input.window_exists || now.duration_since(at) >= LOADING_MAX;
        }
        if self.done {
            close
        } else if self.opened_at.is_none() {
            self.opened_at = Some(now);
            LoadingAction::Open
        } else {
            LoadingAction::Nothing
        }
    }
}

/// Size the screen is drawn for, in logical pixels.
const DESIGN: (f64, f64) = (1280.0, 800.0);
/// Room left for the borders and the title bar.
const FRAME_W: f64 = 16.0;
const FRAME_H: f64 = 40.0;

/// Inner width, height and zoom of the window on a work area of that logical
/// size: the whole screen shrinks to fit, it is never cut off.
pub fn window_fit(work_width: f64, work_height: f64) -> (f64, f64, f64) {
    let zoom = ((work_width - FRAME_W) / DESIGN.0)
        .min((work_height - FRAME_H) / DESIGN.1)
        .clamp(0.5, 1.0);
    ((DESIGN.0 * zoom).floor(), (DESIGN.1 * zoom).floor(), zoom)
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_window_never_outgrows_the_screen() {
        // Large enough: as designed.
        assert_eq!(window_fit(1920.0, 1032.0), (1280.0, 800.0, 1.0));
        // 1366x768, and 1080p at 150 % (1280x720), taskbar taken off.
        for (w, h) in [(1366.0, 728.0), (1280.0, 680.0), (1024.0, 728.0)] {
            let (width, height, zoom) = window_fit(w, h);
            assert!(width <= w - FRAME_W && height <= h - FRAME_H, "{w}x{h}");
            assert!(zoom < 1.0 && (width / zoom - 1280.0).abs() < 1.0);
            assert!((height / zoom - 800.0).abs() < 1.0);
        }
    }

    use super::*;

    fn input() -> LoadingInput {
        LoadingInput {
            enabled: true,
            phase: GameflowPhase::InProgress,
            queue_id: Some(420),
            game_time: None,
            window_exists: false,
        }
    }

    fn open() -> LoadingInput {
        LoadingInput {
            window_exists: true,
            ..input()
        }
    }

    #[test]
    fn opens_while_the_game_loads_and_closes_when_the_clock_runs() {
        let (mut gate, now) = (LoadingGate::default(), Instant::now());
        let starting = LoadingInput {
            phase: GameflowPhase::Other("GameStart".into()),
            ..input()
        };
        assert_eq!(gate.step(&starting, now), LoadingAction::Open);
        assert_eq!(gate.step(&open(), now), LoadingAction::Nothing);
        let playing = LoadingInput {
            game_time: Some(3.0),
            ..open()
        };
        assert_eq!(gate.step(&playing, now), LoadingAction::Close);
        // The game stops answering for a moment: not reopened.
        assert_eq!(gate.step(&input(), now), LoadingAction::Nothing);
    }

    #[test]
    fn a_window_the_player_closed_stays_closed_until_the_next_game() {
        let (mut gate, now) = (LoadingGate::default(), Instant::now());
        assert_eq!(gate.step(&input(), now), LoadingAction::Open);
        assert_eq!(gate.step(&input(), now), LoadingAction::Nothing);
        let lobby = LoadingInput {
            phase: GameflowPhase::Lobby,
            ..input()
        };
        assert_eq!(gate.step(&lobby, now), LoadingAction::Nothing);
        assert_eq!(gate.step(&input(), now), LoadingAction::Open);
    }

    #[test]
    fn never_opens_when_disabled_in_a_custom_game_or_an_unknown_queue() {
        let now = Instant::now();
        for blocked in [
            LoadingInput {
                enabled: false,
                ..input()
            },
            LoadingInput {
                queue_id: Some(0),
                ..input()
            },
            LoadingInput {
                queue_id: None,
                ..input()
            },
            LoadingInput {
                phase: GameflowPhase::ChampSelect,
                ..input()
            },
        ] {
            assert_eq!(
                LoadingGate::default().step(&blocked, now),
                LoadingAction::Nothing,
                "{blocked:?}"
            );
            let shown = LoadingInput {
                window_exists: true,
                ..blocked
            };
            assert_eq!(
                LoadingGate::default().step(&shown, now),
                LoadingAction::Close
            );
        }
    }

    #[test]
    fn closes_after_ten_minutes_whatever_happens() {
        let (mut gate, now) = (LoadingGate::default(), Instant::now());
        gate.step(&input(), now);
        assert_eq!(gate.step(&open(), now + LOADING_MAX), LoadingAction::Close);
    }
}
