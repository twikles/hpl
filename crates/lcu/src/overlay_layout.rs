//! Where the overlay window goes, and when it may be moved. Pure: the app
//! applies it. The overlay shows the same fixed pre-game data wherever it is.

use hpl_shared::{GameflowPhase, OverlayPosition};

/// The overlay snaps to this grid, in logical pixels.
pub const GRID: i32 = 20;
const WIDTH: f64 = 200.0;
const HEIGHT: f64 = 300.0;
/// Height with the detailed panel (runes, spells, skill order).
const DETAILED_HEIGHT: f64 = 440.0;

/// Position and size, in logical pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Area {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// A screen as Windows gives it: physical pixels on the whole desktop (negative
/// left of or above the primary one) and its own scale factor. An [`Area`] and a
/// saved [`OverlayPosition`] are logical pixels from its top left corner, so the
/// same place holds on whichever screen shows the game.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Screen {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale: f64,
}

impl Screen {
    pub fn logical_size(&self) -> (f64, f64) {
        (
            f64::from(self.width) / self.scale,
            f64::from(self.height) / self.scale,
        )
    }

    /// Position and size of `area` on the desktop, in physical pixels.
    pub fn to_physical(&self, area: Area) -> ((i32, i32), (u32, u32)) {
        let physical = |logical: f64| (logical * self.scale).round();
        (
            (
                self.x + physical(area.x) as i32,
                self.y + physical(area.y) as i32,
            ),
            (physical(area.width) as u32, physical(area.height) as u32),
        )
    }

    /// The position to keep for a window dropped at `at` (physical pixels).
    pub fn snapped(&self, at: (i32, i32), scale: u32) -> OverlayPosition {
        let logical = |value: i32, origin: i32| f64::from(value - origin) / self.scale;
        snapped(
            logical(at.0, self.x),
            logical(at.1, self.y),
            self.logical_size(),
            scale,
        )
    }

    fn contains(&self, (x, y): (i32, i32)) -> bool {
        let inside = |value: i32, origin: i32, length: u32| {
            (0..i64::from(length)).contains(&(i64::from(value) - i64::from(origin)))
        };
        inside(x, self.x, self.width) && inside(y, self.y, self.height)
    }
}

/// The screen showing this desktop point.
pub fn screen_at(screens: &[Screen], point: (i32, i32)) -> Option<usize> {
    screens.iter().position(|s| s.contains(point))
}

/// Zoom of the overlay: 70 to 150 %, 0 meaning 100.
pub fn scale_percent(scale: u32) -> u32 {
    match scale {
        0 => 100,
        s => s.clamp(70, 150),
    }
}

fn size(scale: u32) -> (f64, f64) {
    let factor = f64::from(scale_percent(scale)) / 100.0;
    (WIDTH * factor, HEIGHT * factor)
}

/// Keeps a window of `length` inside `0..screen`.
fn inside(value: f64, length: f64, screen: f64) -> f64 {
    value.min(screen - length).max(0.0)
}

/// The overlay's window: at the saved position, else on the right edge,
/// always inside the screen.
pub fn panel_area(screen: (f64, f64), position: Option<OverlayPosition>, scale: u32) -> Area {
    let (width, height) = size(scale);
    let (x, y) = match position {
        Some(p) => (f64::from(p.x), f64::from(p.y)),
        None => (screen.0 - width - 8.0, 160.0),
    };
    Area {
        x: inside(x, width, screen.0),
        y: inside(y, height, screen.1),
        width,
        height,
    }
}

/// The same window made tall enough for the detailed panel, still on screen.
pub fn with_details(area: Area, screen: (f64, f64)) -> Area {
    let height = area.height * DETAILED_HEIGHT / HEIGHT;
    Area {
        y: inside(area.y, height, screen.1),
        height,
        ..area
    }
}

/// Whether the game's settings (LCU `game-settings`) ask for the exclusive
/// full screen, over which no window can draw. `None` when they do not say.
pub fn exclusive_fullscreen(settings: &serde_json::Value) -> Option<bool> {
    settings["General"]["WindowMode"].as_u64().map(|m| m == 0)
}

/// The position to save after a move: on the grid, inside the screen.
pub fn snapped(x: f64, y: f64, screen: (f64, f64), scale: u32) -> OverlayPosition {
    let (width, height) = size(scale);
    let grid = f64::from(GRID);
    let snap =
        |v: f64, length: f64, screen: f64| inside((v / grid).round() * grid, length, screen) as i32;
    OverlayPosition {
        x: snap(x, width, screen.0),
        y: snap(y, height, screen.1),
    }
}

/// A game is running: the overlay lets every click through and cannot be moved.
pub fn game_running(phase: &GameflowPhase) -> bool {
    match phase {
        GameflowPhase::InProgress => true,
        GameflowPhase::Other(other) => other == "GameStart" || other == "Reconnect",
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: (f64, f64) = (1920.0, 1080.0);

    fn area(x: f64, y: f64, width: f64, height: f64) -> Area {
        Area {
            x,
            y,
            width,
            height,
        }
    }

    fn at(x: i32, y: i32) -> OverlayPosition {
        OverlayPosition { x, y }
    }

    #[test]
    fn without_a_saved_position_the_overlay_keeps_its_old_place() {
        assert_eq!(
            panel_area(SCREEN, None, 0),
            area(1712.0, 160.0, 200.0, 300.0)
        );
        assert_eq!(
            panel_area(SCREEN, None, 150),
            area(1612.0, 160.0, 300.0, 450.0)
        );
    }

    #[test]
    fn a_saved_position_is_kept_inside_the_screen() {
        assert_eq!(
            panel_area(SCREEN, Some(at(40, 60)), 0),
            area(40.0, 60.0, 200.0, 300.0)
        );
        // A smaller screen than the one it was saved on.
        assert_eq!(
            panel_area((1280.0, 720.0), Some(at(1700, 900)), 0),
            area(1080.0, 420.0, 200.0, 300.0)
        );
        assert_eq!(panel_area(SCREEN, Some(at(-50, -5)), 0).x, 0.0);
    }

    #[test]
    fn the_scale_stays_between_70_and_150_percent() {
        assert_eq!(
            [0, 10, 100, 120, 900].map(scale_percent),
            [100, 70, 100, 120, 150]
        );
    }

    #[test]
    fn a_move_snaps_to_the_grid_and_stays_on_screen() {
        assert_eq!(snapped(31.0, 49.0, SCREEN, 0), at(40, 40));
        assert_eq!(snapped(-30.0, 2000.0, SCREEN, 0), at(0, 780));
        assert_eq!(snapped(1915.0, 5.0, SCREEN, 0), at(1720, 0));
    }

    #[test]
    fn a_game_runs_from_its_start_to_its_reconnection() {
        for phase in [
            GameflowPhase::InProgress,
            GameflowPhase::Other("GameStart".into()),
            GameflowPhase::Other("Reconnect".into()),
        ] {
            assert!(game_running(&phase), "{phase:?}");
        }
        for phase in [
            GameflowPhase::Idle,
            GameflowPhase::Lobby,
            GameflowPhase::ChampSelect,
            GameflowPhase::EndOfGame,
        ] {
            assert!(!game_running(&phase), "{phase:?}");
        }
    }

    #[test]
    fn the_detailed_panel_is_taller_and_stays_on_screen() {
        let low = panel_area(SCREEN, Some(at(100, 780)), 100);
        let tall = with_details(low, SCREEN);
        assert_eq!((tall.width, tall.height), (200.0, 440.0));
        assert_eq!((tall.x, tall.y), (100.0, 640.0));
    }

    #[test]
    fn only_the_exclusive_full_screen_hides_the_overlay() {
        let mode = |m: u64| serde_json::json!({"General": {"WindowMode": m}});
        assert_eq!(exclusive_fullscreen(&mode(0)), Some(true));
        assert_eq!(exclusive_fullscreen(&mode(1)), Some(false));
        assert_eq!(exclusive_fullscreen(&mode(2)), Some(false));
        assert_eq!(exclusive_fullscreen(&serde_json::json!({})), None);
    }

    /// Primary in 4K at 150 %, a 1080p screen at 100 % to its right, one above
    /// at 125 % (negative coordinates).
    const SCREENS: [Screen; 3] = [
        Screen {
            x: 0,
            y: 0,
            width: 3840,
            height: 2160,
            scale: 1.5,
        },
        Screen {
            x: 3840,
            y: 200,
            width: 1920,
            height: 1080,
            scale: 1.0,
        },
        Screen {
            x: 100,
            y: -1440,
            width: 2560,
            height: 1440,
            scale: 1.25,
        },
    ];

    #[test]
    fn a_point_belongs_to_the_screen_showing_it() {
        assert_eq!(screen_at(&SCREENS, (10, 10)), Some(0));
        assert_eq!(screen_at(&SCREENS, (3840, 700)), Some(1));
        assert_eq!(screen_at(&SCREENS, (600, -5)), Some(2));
        // A minimised window sits far off every screen.
        assert_eq!(screen_at(&SCREENS, (-32000, -32000)), None);
    }

    #[test]
    fn the_panel_is_placed_on_the_screen_of_the_game_at_its_scale() {
        for (screen, x, y, width) in [
            // Right edge of each screen: 8 logical pixels from it, 160 down.
            (SCREENS[0], 3840 - 312, 240, 300),
            (SCREENS[1], 3840 + 1920 - 208, 360, 200),
            (SCREENS[2], 100 + 2560 - 260, -1440 + 200, 250),
        ] {
            let area = panel_area(screen.logical_size(), None, 100);
            assert_eq!(
                screen.to_physical(area),
                ((x, y), (width, width * 3 / 2)),
                "{screen:?}"
            );
        }
    }

    #[test]
    fn a_dragged_window_is_kept_relative_to_its_screen() {
        // Dropped 100 by 40 logical pixels inside the second screen.
        let kept = SCREENS[1].snapped((3940, 240), 100);
        assert_eq!(kept, at(100, 40));
        // The same place on a screen at 150 %.
        assert_eq!(SCREENS[0].snapped((150, 60), 100), at(100, 40));
        let area = panel_area(SCREENS[2].logical_size(), Some(kept), 100);
        assert_eq!(SCREENS[2].to_physical(area).0, (225, -1390));
    }
}
