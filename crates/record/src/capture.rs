//! Capture of the game window (Windows.Graphics.Capture) into H.264 MP4 files
//! (MediaTranscoder), through the `windows-capture` crate. Only the window
//! titled as the game's is recorded, never the screen; nothing is injected and
//! the game's process is never opened.
//!
//! Frames arrive in a COM callback: a panic unwinding out of it would end the
//! whole app, so everything run there is caught.

use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, TryLockError};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use windows::core::HSTRING;
use windows::Foundation::TimeSpan;
use windows::Media::Editing::{MediaClip, MediaComposition};
use windows::Media::Transcoding::TranscodeFailureReason;
use windows::Storage::{CreationCollisionOption, StorageFile, StorageFolder};
use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
use windows::Win32::System::Diagnostics::Debug::MessageBeep;
use windows::Win32::System::SystemInformation::GetLocalTime;
use windows::Win32::UI::WindowsAndMessaging::MB_OK;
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

use crate::{
    buffer_files, clip_cut, clip_name, even, file_name, mark_line, marks_name, new_segment,
    Closing, Options, Stamp, Throttle, BUFFER_DIR, CLIP_SEGMENT, GAME_WINDOW, SEGMENT,
};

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

/// The files of one capture, shared between it and the clip saver.
#[derive(Default)]
struct Files {
    /// Finalised ones, oldest first.
    done: Mutex<Vec<PathBuf>>,
    closing: Mutex<Closing>,
    /// Held while a clip is being made: nothing is deleted meanwhile.
    composing: Mutex<()>,
}

impl Files {
    fn done(&self) -> std::sync::MutexGuard<'_, Vec<PathBuf>> {
        self.done.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn closing(&self) -> std::sync::MutexGuard<'_, Closing> {
        self.closing.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Deletes buffer files beyond `keep`, unless a clip is reading them.
    fn prune(&self, keep: usize) {
        let _free = match self.composing.try_lock() {
            Ok(guard) => guard,
            Err(TryLockError::Poisoned(e)) => e.into_inner(),
            Err(TryLockError::WouldBlock) => return,
        };
        let mut done = self.done();
        while done.len() > keep {
            let old = done.remove(0);
            if let Err(e) = std::fs::remove_file(&old) {
                tracing::debug!("tampon non effacé : {e}");
            }
        }
    }
}

/// Empties the buffer folder of HPL's own files.
fn clear_buffer(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir.join(BUFFER_DIR)) else {
        return;
    };
    for entry in entries.filter_map(Result::ok) {
        let name = entry.file_name();
        if name.to_string_lossy().starts_with("HPL_") {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

struct Flags {
    options: Options,
    files: Arc<Files>,
    dir: PathBuf,
    stamp: Stamp,
    dead: Arc<AtomicBool>,
    broken: Arc<AtomicBool>,
}

struct Segment {
    path: PathBuf,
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
            .is_some_and(|s| new_segment(ticks - s.start, self.length(), size, s.size))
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

    fn length(&self) -> Duration {
        if self.flags.options.clips_only {
            CLIP_SEGMENT
        } else {
            SEGMENT
        }
    }

    fn folder(&self) -> PathBuf {
        if self.flags.options.clips_only {
            self.flags.dir.join(BUFFER_DIR)
        } else {
            self.flags.dir.clone()
        }
    }

    fn open(&mut self, start: i64, size: (u32, u32)) -> Result<Segment, Error> {
        // The encoder truncates an existing file: never reuse a name.
        let path = loop {
            self.part += 1;
            let path = self.folder().join(file_name(self.flags.stamp, self.part));
            if !path.exists() {
                break path;
            }
        };
        let encoder = VideoEncoder::new(
            VideoSettingsBuilder::new(size.0, size.1)
                .sub_type(VideoSettingsSubType::H264)
                .bitrate(self.flags.options.quality.bitrate)
                .frame_rate(self.flags.options.quality.fps),
            AudioSettingsBuilder::default().disabled(true),
            ContainerSettingsBuilder::default(),
            &path,
        )?;
        Ok(Segment {
            path,
            encoder,
            start,
            size,
        })
    }

    /// Finalises the current file on another thread.
    fn close_segment(&mut self) {
        self.closing.retain(|t| !t.is_finished());
        if let Some(segment) = self.segment.take() {
            let files = self.flags.files.clone();
            let options = self.flags.options;
            let number = files.closing().begin();
            self.closing.push(std::thread::spawn(move || {
                // Même après une panique, les clips ne doivent pas attendre ce fichier.
                struct End<'a>(&'a Files, u64);
                impl Drop for End<'_> {
                    fn drop(&mut self) {
                        self.0.closing().end(self.1);
                    }
                }
                let end = End(&files, number);
                match segment.encoder.finish() {
                    Ok(()) => {
                        let mut done = files.done();
                        done.push(segment.path);
                        // Names carry the part number: order of recording.
                        done.sort();
                    }
                    Err(e) => tracing::warn!("enregistrement non finalisé : {e}"),
                }
                drop(end);
                if options.clips_only {
                    files.prune(buffer_files(options.clip_minutes));
                }
            }));
        }
    }

    /// Ends the current file now, without waiting for a new frame (there is
    /// none while the game is minimised). Returns the number to wait for.
    fn cut(&mut self) -> u64 {
        self.close_segment();
        self.flags.files.closing().last()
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
            throttle: Throttle::new(ctx.flags.options.quality.fps),
            flags: ctx.flags,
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

/// Clips and marks of a running capture, usable without holding it.
#[derive(Clone)]
pub struct Clipper {
    files: Arc<Files>,
    dir: PathBuf,
    stamp: Stamp,
    started: Instant,
    minutes: u32,
    clips: Arc<AtomicU32>,
    /// [`Handler::cut`] on the running capture.
    cut: Arc<dyn Fn() -> u64 + Send + Sync>,
}

impl Clipper {
    /// Ends the current file and joins the last minutes into a new one.
    /// Blocks for as long as Windows takes to write it.
    pub fn save_clip(&self) -> Result<PathBuf, String> {
        let _busy = self
            .files
            .composing
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        // Lock order: `composing`, then the capture (never the reverse).
        let cut = (self.cut)();
        let asked = Instant::now();
        while !self.files.closing().settled(cut) {
            if asked.elapsed() > Duration::from_secs(15) {
                return Err("le fichier en cours n'a pas pu être fermé".to_string());
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        let parts = self.files.done().clone();
        let n = self.clips.fetch_add(1, Ordering::SeqCst) + 1;
        let name = clip_name(self.stamp, n);
        let wanted = i64::from(self.minutes) * 60 * 10_000_000;
        if let Err(e) = compose(&parts, wanted, &self.dir, &name) {
            // The half written file is the one just created here.
            let out = self.dir.join(&name);
            if std::fs::metadata(&out).is_ok_and(|m| m.len() == 0) {
                let _ = std::fs::remove_file(out);
            }
            return Err(e.to_string());
        }
        beep();
        Ok(self.dir.join(name))
    }

    /// Writes the time of this moment next to the recording.
    pub fn mark(&self) -> std::io::Result<()> {
        use std::io::Write;
        let mut file = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(self.dir.join(marks_name(self.stamp)))?;
        file.write_all(mark_line(self.started.elapsed().as_secs()).as_bytes())?;
        beep();
        Ok(())
    }
}

fn beep() {
    // SAFETY: a system sound, no pointer involved.
    let _ = unsafe { MessageBeep(MB_OK) };
}

fn compose(parts: &[PathBuf], wanted: i64, dir: &Path, name: &str) -> Result<(), Error> {
    let mut clips = Vec::new();
    let mut durations = Vec::new();
    for part in parts {
        let file = StorageFile::GetFileFromPathAsync(&HSTRING::from(part.as_os_str()))?.join()?;
        let clip = MediaClip::CreateFromFileAsync(&file)?.join()?;
        durations.push(clip.OriginalDuration()?.Duration);
        clips.push(clip);
    }
    let (first, trim) = clip_cut(&durations, wanted).ok_or("rien à enregistrer")?;
    clips[first].SetTrimTimeFromStart(TimeSpan { Duration: trim })?;
    let composition = MediaComposition::new()?;
    for clip in &clips[first..] {
        composition.Clips()?.Append(clip)?;
    }
    let folder = StorageFolder::GetFolderFromPathAsync(&HSTRING::from(dir.as_os_str()))?.join()?;
    let out = folder
        .CreateFileAsync(&HSTRING::from(name), CreationCollisionOption::FailIfExists)?
        .join()?;
    let result = composition.RenderToFileAsync(&out)?.join()?;
    if result != TranscodeFailureReason::None {
        return Err(format!("Windows n'a pas écrit le clip ({})", result.0).into());
    }
    Ok(())
}

/// A running capture, on its own thread.
pub struct Recorder {
    clipper: Clipper,
    clips_only: bool,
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
    pub fn start(dir: &Path, options: Options) -> Result<Recorder, String> {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        if options.clips_only {
            std::fs::create_dir_all(dir.join(BUFFER_DIR)).map_err(|e| e.to_string())?;
        }
        clear_buffer(dir);
        let dead = Arc::new(AtomicBool::new(false));
        let broken = Arc::new(AtomicBool::new(false));
        let files = Arc::new(Files::default());
        let stamp = now();
        let shared = files.clone();
        let flags = Flags {
            options,
            files,
            broken: broken.clone(),
            dir: dir.to_path_buf(),
            stamp,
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
            Ok(Ok(control)) => {
                let handler = control.callback();
                Ok(Recorder {
                    clipper: Clipper {
                        files: shared,
                        dir: dir.to_path_buf(),
                        stamp,
                        started: Instant::now(),
                        minutes: options.clip_minutes,
                        clips: Default::default(),
                        cut: Arc::new(move || handler.lock().cut()),
                    },
                    clips_only: options.clips_only,
                    control: Some(control),
                    dead,
                    broken,
                })
            }
            Ok(Err(e)) => Err(e),
            Err(_) => Err("panique au démarrage de la capture".to_string()),
        }
    }

    pub fn clipper(&self) -> Option<Clipper> {
        Some(self.clipper.clone())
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
        // After the capture is released: a clip being made takes it while
        // holding `composing`.
        if self.clips_only {
            let _free = self
                .clipper
                .files
                .composing
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            clear_buffer(&self.clipper.dir);
        }
    }
}

impl Drop for Recorder {
    fn drop(&mut self) {
        self.end();
    }
}
