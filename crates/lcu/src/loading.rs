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

#[cfg(test)]
mod tests {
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
