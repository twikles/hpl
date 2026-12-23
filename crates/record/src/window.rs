//! Brings the League client back in front. Only the window order changes:
//! nothing is typed, clicked or sent to the client.

use windows::core::{w, HSTRING, PCWSTR};
use windows::Win32::Foundation::RECT;
use windows::Win32::UI::WindowsAndMessaging::{
    FindWindowW, GetWindowRect, IsIconic, SetForegroundWindow, ShowWindow, SW_RESTORE,
};

/// False when the client's window was not found or Windows refused.
pub fn focus_league_client() -> bool {
    // SAFETY: constant strings, and a handle Windows has just returned.
    unsafe {
        let Ok(window) = FindWindowW(w!("RCLIENT"), w!("League of Legends")) else {
            return false;
        };
        if IsIconic(window).as_bool() {
            let _ = ShowWindow(window, SW_RESTORE);
        }
        SetForegroundWindow(window).as_bool()
    }
}

/// Middle of the game's window on the desktop, in physical pixels. Only its
/// place is asked to Windows: the game's process is never opened.
pub fn game_window_center() -> Option<(i32, i32)> {
    let title = HSTRING::from(crate::GAME_WINDOW);
    let mut rect = RECT::default();
    // SAFETY: a NUL terminated title, a handle Windows has just returned and a
    // valid pointer to a RECT.
    unsafe {
        let window = FindWindowW(PCWSTR::null(), &title).ok()?;
        if IsIconic(window).as_bool() {
            return None;
        }
        GetWindowRect(window, &mut rect).ok()?;
    }
    Some((
        rect.left + (rect.right - rect.left) / 2,
        rect.top + (rect.bottom - rect.top) / 2,
    ))
}
