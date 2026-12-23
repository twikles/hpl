//! Brings the League client back in front. Only the window order changes:
//! nothing is typed, clicked or sent to the client.

use windows::core::w;
use windows::Win32::UI::WindowsAndMessaging::{
    FindWindowW, IsIconic, SetForegroundWindow, ShowWindow, SW_RESTORE,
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
