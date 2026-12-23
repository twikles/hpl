//! Global shortcuts, registered with Windows while they are needed and
//! released when the value is dropped. The keys are taken from every program
//! meanwhile; nothing is typed or sent anywhere.

use std::sync::mpsc;
use std::thread::JoinHandle;

use windows::Win32::Foundation::{LPARAM, WPARAM};
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    RegisterHotKey, UnregisterHotKey, HOT_KEY_MODIFIERS, MOD_NOREPEAT,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetMessageW, PostThreadMessageW, MSG, WM_HOTKEY, WM_QUIT,
};

use crate::Shortcut;

pub struct Hotkeys {
    thread_id: u32,
    thread: Option<JoinHandle<()>>,
}

impl Hotkeys {
    /// `on_press` receives the index of the pressed shortcut, on a thread of
    /// its own. A shortcut another program holds is left out (logged).
    pub fn register(
        shortcuts: &'static [Shortcut],
        on_press: impl Fn(usize) + Send + 'static,
    ) -> Option<Hotkeys> {
        let (ready, started) = mpsc::channel();
        let thread = std::thread::Builder::new()
            .name("hpl-hotkeys".into())
            .spawn(move || run(shortcuts, on_press, ready))
            .ok()?;
        let thread_id = started.recv().ok()?;
        Some(Hotkeys {
            thread_id,
            thread: Some(thread),
        })
    }
}

/// Registration and messages belong to one thread.
fn run(shortcuts: &[Shortcut], on_press: impl Fn(usize), ready: mpsc::Sender<u32>) {
    let mut msg = MSG::default();
    for (id, s) in shortcuts.iter().enumerate() {
        let modifiers = HOT_KEY_MODIFIERS(s.modifiers) | MOD_NOREPEAT;
        // SAFETY: no window, an id unique to this thread.
        if let Err(e) = unsafe { RegisterHotKey(None, id as i32, modifiers, s.key) } {
            tracing::warn!("raccourci {} déjà pris : {e}", s.label);
        }
    }
    // SAFETY: takes no argument.
    let _ = ready.send(unsafe { GetCurrentThreadId() });
    // SAFETY: `msg` is a valid structure; ends on WM_QUIT or an error.
    while unsafe { GetMessageW(&mut msg, None, 0, 0) }.0 > 0 {
        if msg.message == WM_HOTKEY {
            on_press(msg.wParam.0);
        }
    }
    for id in 0..shortcuts.len() {
        // SAFETY: releases what this thread registered.
        let _ = unsafe { UnregisterHotKey(None, id as i32) };
    }
}

impl Drop for Hotkeys {
    fn drop(&mut self) {
        // SAFETY: a thread message with no payload.
        let posted =
            unsafe { PostThreadMessageW(self.thread_id, WM_QUIT, WPARAM(0), LPARAM(0)) }.is_ok();
        if let Some(thread) = self.thread.take().filter(|_| posted) {
            let _ = thread.join();
        }
    }
}
