//! Capture of the game window (Windows.Graphics.Capture) into H.264 MP4 files
//! (MediaTranscoder), through the `windows-capture` crate. Only the window
//! titled as the game's is recorded, never the screen; nothing is injected and
//! the game's process is never opened.
//!
//! Frames arrive in a COM callback: a panic unwinding out of it would end the
//! whole app, so everything run there is caught.

use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;

use windows::core::HSTRING;
use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
use windows::Win32::System::SystemInformation::GetLocalTime;
use windows_capture::capture::{CaptureControl, Context, GraphicsCaptureApiHandler};
use windows_capture::encoder::{
    AudioSettingsBuilder, ContainerSettingsBuilder, VideoEncoder, VideoSettingsBuilder,
    VideoSettingsSubType,
};
use windows_capture::frame::Frame;
use windows_capture::graphics_capture_api::InternalCaptureControl;
use windows_capture::settings::{
    ColorFormat, CursorCaptureSettings, DirtyRegionSettings, DrawBorderSettings,
    MinimumUpdateIntervalSettings, SecondaryWindowSettings, Settings,
};
use windows_capture::window::Window;

use crate::{even, file_name, new_segment, Stamp, Throttle, BITRATE, FRAMES_PER_SECOND};

const GAME_WINDOW: &str = "League of Legends (TM) Client";

type Error = Box<dyn std::error::Error + Send + Sync>;

/// Free bytes for the current user on the disk of `dir` (or of its closest
/// existing parent).
pub fn free_bytes(dir: &Path) -> Option<u64> {
    let existing = dir.ancestors().find(|p| p.exists())?;
    let path = HSTRING::from(existing.as_os_str());
    let mut free = 0u64;
    // SAFETY: a NUL terminated path and a valid pointer to a u64.
    unsafe { GetDiskFreeSpaceExW(&path, Some(&mut free), None, None) }.ok()?;
    Some(free)
}

fn now() -> Stamp {
    // SAFETY: takes no argument and returns a plain structure.
    let t = unsafe { GetLocalTime() };
    Stamp {
        year: t.wYear,
        month: t.wMonth,
        day: t.wDay,
        hour: t.wHour,
        minute: t.wMinute,
        second: t.wSecond,
    }
}

struct Flags {
    dir: PathBuf,
    stamp: Stamp,
    dead: Arc<AtomicBool>,
    broken: Arc<AtomicBool>,
}

struct Segment {
    encoder: VideoEncoder,
    start: i64,
    size: (u32, u32),
}

struct Handler {
    flags: Flags,
    throttle: Throttle,
    segment: Option<Segment>,
    part: u32,
    /// Files being finalised.
    closing: Vec<JoinHandle<()>>,
}

impl Handler {
    fn push(&mut self, frame: &Frame) -> Result<(), Error> {
        let ticks = frame.timestamp()?.Duration;
        if !self.throttle.accept(ticks) {
            return Ok(());
        }
        let size = (even(frame.width()), even(frame.height()));
        if self
            .segment
            .as_ref()
            .is_some_and(|s| new_segment(ticks - s.start, size, s.size))
        {
            self.close_segment();
        }
        if self.segment.is_none() {
            self.segment = Some(self.open(ticks, size)?);
        }
        if let Some(segment) = &mut self.segment {
            segment.encoder.send_frame(frame)?;
        }
        Ok(())
    }

    fn open(&mut self, start: i64, size: (u32, u32)) -> Result<Segment, Error> {
        // The encoder truncates an existing file: never reuse a name.
        let path = loop {
            self.part += 1;
            let path = self.flags.dir.join(file_name(self.flags.stamp, self.part));
            if !path.exists() {
                break path;
            }
        };
        let encoder = VideoEncoder::new(
            VideoSettingsBuilder::new(size.0, size.1)
                .sub_type(VideoSettingsSubType::H264)
                .bitrate(BITRATE)
                .frame_rate(FRAMES_PER_SECOND),
            AudioSettingsBuilder::default().disabled(true),
            ContainerSettingsBuilder::default(),
            path,
        )?;
        Ok(Segment {
            encoder,
            start,
            size,
        })
    }

    /// Finalises the current file on another thread.
    fn close_segment(&mut self) {
        self.closing.retain(|t| !t.is_finished());
        if let Some(segment) = self.segment.take() {
            self.closing.push(std::thread::spawn(move || {
                if let Err(e) = segment.encoder.finish() {
                    tracing::warn!("enregistrement non finalisé : {e}");
                }
            }));
        }
    }

    fn finish(&mut self) {
        self.close_segment();
        for thread in self.closing.drain(..) {
            if thread.join().is_err() {
                tracing::warn!("finalisation d'un enregistrement interrompue");
            }
        }
    }
}

impl GraphicsCaptureApiHandler for Handler {
    type Flags = Flags;
    type Error = Error;

    fn new(ctx: Context<Flags>) -> Result<Self, Error> {
        Ok(Self {
            flags: ctx.flags,
            throttle: Throttle::default(),
            segment: None,
            part: 0,
            closing: Vec::new(),
        })
    }

    fn on_frame_arrived(
        &mut self,
        frame: &mut Frame,
        control: InternalCaptureControl,
    ) -> Result<(), Error> {
        let healthy = match catch_unwind(AssertUnwindSafe(|| self.push(frame))) {
            Ok(Ok(())) => true,
            Ok(Err(e)) => {
                tracing::warn!("enregistrement interrompu : {e}");
                false
            }
            Err(_) => {
                tracing::error!("enregistrement interrompu : panique de l'encodeur");
                false
            }
        };
        if !healthy {
            self.flags.broken.store(true, Ordering::Relaxed);
            self.flags.dead.store(true, Ordering::Relaxed);
            control.stop();
        }
        Ok(())
    }

    /// The game window closed.
    fn on_closed(&mut self) -> Result<(), Error> {
        self.flags.dead.store(true, Ordering::Relaxed);
        Ok(())
    }
}

/// A running capture, on its own thread.
pub struct Recorder {
    control: Option<CaptureControl<Handler, Error>>,
    dead: Arc<AtomicBool>,
    broken: Arc<AtomicBool>,
}

// The app shares it between its threads.
const _: fn() = || {
    fn shared<T: Send>() {}
    shared::<Recorder>();
};

impl Recorder {
    /// Records the game window into `dir`. Fails while there is no such window.
    pub fn start(dir: &Path) -> Result<Recorder, String> {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        let dead = Arc::new(AtomicBool::new(false));
        let broken = Arc::new(AtomicBool::new(false));
        let flags = Flags {
            broken: broken.clone(),
            dir: dir.to_path_buf(),
            stamp: now(),
            dead: dead.clone(),
        };
        let started = catch_unwind(AssertUnwindSafe(move || {
            let window = Window::from_name(GAME_WINDOW).map_err(|e| e.to_string())?;
            // Defaults everywhere: asking for a setting this Windows lacks
            // makes the capture fail.
            let settings = Settings::new(
                window,
                CursorCaptureSettings::Default,
                DrawBorderSettings::Default,
                SecondaryWindowSettings::Default,
                MinimumUpdateIntervalSettings::Default,
                DirtyRegionSettings::Default,
                ColorFormat::Bgra8,
                flags,
            );
            Handler::start_free_threaded(settings).map_err(|e| e.to_string())
        }));
        match started {
            Ok(Ok(control)) => Ok(Recorder {
                control: Some(control),
                dead,
                broken,
            }),
            Ok(Err(e)) => Err(e),
            Err(_) => Err("panique au démarrage de la capture".to_string()),
        }
    }

    pub fn alive(&self) -> bool {
        !self.dead.load(Ordering::Relaxed)
            && self.control.as_ref().is_some_and(|c| !c.is_finished())
    }

    /// The capture stopped on an error, not because its window closed.
    pub fn broken(&self) -> bool {
        self.broken.load(Ordering::Relaxed)
    }

    /// Stops and finalises the last file. Blocks until it is written.
    pub fn stop(mut self) {
        self.end();
    }

    fn end(&mut self) {
        let Some(control) = self.control.take() else {
            return;
        };
        let handler = control.callback();
        match catch_unwind(AssertUnwindSafe(|| control.stop())) {
            Ok(Ok(())) => {}
            Ok(Err(e)) => tracing::warn!("arrêt de la capture : {e}"),
            Err(_) => tracing::error!("arrêt de la capture : panique"),
        }
        if catch_unwind(AssertUnwindSafe(|| handler.lock().finish())).is_err() {
            tracing::error!("finalisation de l'enregistrement : panique");
        }
    }
}

impl Drop for Recorder {
    fn drop(&mut self) {
        self.end();
    }
}
