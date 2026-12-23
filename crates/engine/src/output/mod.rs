//! Audio device output, and the [`Engine`] handle the app talks to.
//!
//! - `shared`: cpal, sharing the device with other apps.
//! - `exclusive`: WASAPI exclusive mode, for the lowest delay.
//! - `block`: the callback body both of them run.

mod block;
mod devices;
mod exclusive;
mod shared;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

pub use devices::{ExclusiveSupport, OutputDevice, output_devices};

use crate::renderer::{EngineCommand, EngineLink, MAX_DECKS, Shared};
use crate::state::{DeckSnapshot, EngineStats};

#[derive(Debug, thiserror::Error)]
pub enum EngineError {
    #[error("no audio output device found")]
    NoDevice,
    #[error("the chosen audio device is not connected")]
    DeviceMissing,
    #[error("another app has the audio device to itself; close it or choose another device")]
    DeviceInUse,
    #[error(
        "Windows does not let apps take exclusive control of this device; allow it under the \
         device's advanced sound properties, or use shared mode"
    )]
    ExclusiveNotAllowed,
    #[error("this device does not support exclusive mode; use shared mode")]
    ExclusiveUnsupported,
    #[error("could not list the audio devices: {0}")]
    Devices(String),
    #[error("the Windows audio service is not running")]
    ServiceDown,
    #[error("unsupported device sample format {0}")]
    SampleFormat(String),
    #[error("could not open the audio stream: {0}")]
    Stream(String),
    #[error("could not start the audio thread: {0}")]
    Thread(String),
    #[error("deck {0} does not exist")]
    NoSuchDeck(usize),
    #[error("the engine is busy; try again")]
    QueueFull,
}

/// Who else can use the device while Lumindeck runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OutputMode {
    /// Windows mixes all apps and chooses the buffer.
    #[default]
    Shared,
    /// Lumindeck owns the device and chooses the buffer: the lowest delay.
    Exclusive,
}

/// Smallest and largest exclusive-mode buffer the settings may ask for, in milliseconds.
pub const BUFFER_MS: std::ops::RangeInclusive<u32> = 1..=40;

/// Output settings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OutputConfig {
    /// Device identifier from [`output_devices`]; `None` follows the Windows default.
    pub device: Option<String>,
    pub mode: OutputMode,
    /// Exclusive-mode buffer; the device may round it up. Windows sets the buffer in shared mode.
    /// Whole milliseconds because some drivers time their buffers with a millisecond clock and
    /// drift at any other size.
    pub buffer_ms: u32,
}

impl Default for OutputConfig {
    fn default() -> Self {
        Self {
            device: None,
            mode: OutputMode::Shared,
            buffer_ms: 5,
        }
    }
}

/// Facts about the open output stream.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputInfo {
    pub host: String,
    pub device: String,
    pub mode: OutputMode,
    pub sample_rate: u32,
    pub channels: u16,
    pub sample_format: String,
    /// The buffer we set, in exclusive mode. `None` when Windows chose it.
    pub requested_buffer_frames: Option<u32>,
}

/// The running engine. [`shutdown`](Engine::shutdown) or dropping it stops audio and joins its
/// threads.
pub struct Engine {
    commands: Mutex<rtrb::Producer<EngineCommand>>,
    shared: Arc<Shared>,
    /// The master output while it is recorded. Held by the one who does so.
    pub(crate) tape: Mutex<rtrb::Consumer<[f32; 2]>>,
    info: OutputInfo,
    stop: Arc<AtomicBool>,
    threads: Mutex<Vec<JoinHandle<()>>>,
}

impl std::fmt::Debug for Engine {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Engine").field("info", &self.info).finish()
    }
}

impl Engine {
    /// Opens the output device and starts rendering.
    pub fn start(config: OutputConfig) -> Result<Self, EngineError> {
        let (ready_tx, ready_rx) = mpsc::channel::<Result<(OutputInfo, EngineLink), EngineError>>();
        let stop = Arc::new(AtomicBool::new(false));
        let thread_stop = stop.clone();

        // The stream lives and dies on its own thread. In shared mode that thread only waits and
        // the callback runs on cpal's audio thread; in exclusive mode it is the audio thread.
        let audio_thread = std::thread::Builder::new()
            .name("lumindeck-output".into())
            .spawn(move || match config.mode {
                OutputMode::Shared => match shared::open(&config) {
                    Ok((stream, info, link)) => {
                        if ready_tx.send(Ok((info, link))).is_ok() {
                            while !thread_stop.load(Ordering::Acquire) {
                                std::thread::park();
                            }
                        }
                        drop(stream);
                    }
                    Err(e) => {
                        let _ = ready_tx.send(Err(e));
                    }
                },
                OutputMode::Exclusive => match exclusive::open(&config) {
                    Ok((stream, info, link)) => {
                        if ready_tx.send(Ok((info, link))).is_ok() {
                            stream.run(&thread_stop);
                        }
                    }
                    Err(e) => {
                        let _ = ready_tx.send(Err(e));
                    }
                },
            })
            .map_err(|e| EngineError::Thread(e.to_string()))?;

        let (info, link) = ready_rx
            .recv()
            .map_err(|_| EngineError::Thread("audio thread exited during start".into()))??;

        let gc_thread = spawn_garbage_collector(link.garbage, stop.clone())?;
        Ok(Self {
            commands: Mutex::new(link.commands),
            shared: link.shared,
            tape: Mutex::new(link.tape),
            info,
            stop,
            threads: Mutex::new(vec![audio_thread, gc_thread]),
        })
    }

    /// Stops audio and releases the device, even while other handles to the engine remain.
    pub fn shutdown(&self) {
        self.stop.store(true, Ordering::Release);
        if let Ok(mut threads) = self.threads.lock() {
            for thread in threads.drain(..) {
                thread.thread().unpark();
                let _ = thread.join();
            }
        }
    }

    pub(crate) fn shared(&self) -> &Shared {
        &self.shared
    }

    pub fn info(&self) -> &OutputInfo {
        &self.info
    }

    pub fn sample_rate(&self) -> u32 {
        self.info.sample_rate
    }

    /// Queues a command for the audio thread.
    pub fn send(&self, command: EngineCommand) -> Result<(), EngineError> {
        let deck = match &command {
            EngineCommand::Load { deck, .. }
            | EngineCommand::Unload { deck }
            | EngineCommand::Play { deck }
            | EngineCommand::Pause { deck }
            | EngineCommand::Seek { deck, .. }
            | EngineCommand::Cue { deck, .. }
            | EngineCommand::HotCue { deck, .. }
            | EngineCommand::CueEnd { deck }
            | EngineCommand::SetCue { deck, .. }
            | EngineCommand::SetLoop { deck, .. }
            | EngineCommand::Roll { deck, .. }
            | EngineCommand::EndRoll { deck }
            | EngineCommand::ExitLoop { deck }
            | EngineCommand::Reloop { deck }
            | EngineCommand::Jump { deck, .. }
            | EngineCommand::Sync { deck, .. }
            | EngineCommand::Reverse { deck, .. }
            | EngineCommand::Brake { deck }
            | EngineCommand::Spinback { deck }
            | EngineCommand::SetPitch { deck, .. }
            | EngineCommand::Bend { deck, .. }
            | EngineCommand::KeyLock { deck, .. }
            | EngineCommand::KeyShift { deck, .. }
            | EngineCommand::ScratchGrab { deck }
            | EngineCommand::ScratchMove { deck, .. }
            | EngineCommand::ScratchStroke { deck, .. }
            | EngineCommand::ScratchRelease { deck } => Some(*deck),
            EngineCommand::Mixer(change) => change.deck(),
            EngineCommand::Motor { .. }
            | EngineCommand::Record { .. }
            | EngineCommand::ResetCounters => None,
        };
        if let Some(deck) = deck
            && deck >= MAX_DECKS
        {
            return Err(EngineError::NoSuchDeck(deck));
        }
        let mut commands = self
            .commands
            .lock()
            .map_err(|_| EngineError::Thread("command queue poisoned".into()))?;
        commands.push(command).map_err(|_| EngineError::QueueFull)
    }

    pub fn deck(&self, deck: usize) -> Option<DeckSnapshot> {
        self.shared.decks.get(deck).map(|d| d.snapshot())
    }

    pub fn mixer(&self) -> crate::MixerSnapshot {
        self.shared.mixer.snapshot()
    }

    pub fn stats(&self) -> EngineStats {
        self.shared.counters.stats(self.now_ns())
    }

    /// Nanoseconds on the same clock as deck timestamps. It keeps running across engine restarts.
    pub fn now_ns(&self) -> u64 {
        self.shared.nanos_since_start(Instant::now())
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn spawn_garbage_collector(
    mut garbage: rtrb::Consumer<Arc<crate::track::TrackBuffer>>,
    stop: Arc<AtomicBool>,
) -> Result<JoinHandle<()>, EngineError> {
    std::thread::Builder::new()
        .name("lumindeck-gc".into())
        .spawn(move || {
            loop {
                while let Ok(track) = garbage.pop() {
                    track.cancel();
                    drop(track);
                }
                if stop.load(Ordering::Acquire) {
                    break;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
        })
        .map_err(|e| EngineError::Thread(e.to_string()))
}
