//! Audio device output via cpal, and the [`Engine`] handle the app talks to.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{
    BufferSize, Device, ErrorKind, FromSample, OutputCallbackInfo, SampleFormat, SizedSample,
    StreamConfig, SupportedBufferSize,
};
use serde::Serialize;

use crate::renderer::{
    CallbackTimer, EngineCommand, EngineLink, MAX_BLOCK_FRAMES, MAX_DECKS, Renderer, Shared, create,
};
use crate::state::{DeckSnapshot, EngineStats};

#[derive(Debug, thiserror::Error)]
pub enum EngineError {
    #[error("no audio output device found")]
    NoDevice,
    #[error("the audio device rejected the configuration: {0}")]
    Config(String),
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

/// Output settings. Device and driver selection arrive with the settings screen (phase 2).
#[derive(Debug, Clone, Copy)]
pub struct OutputConfig {
    /// Requested frames per callback; `None` uses the device default.
    pub buffer_frames: Option<u32>,
}

impl Default for OutputConfig {
    fn default() -> Self {
        Self {
            buffer_frames: Some(256),
        }
    }
}

/// Facts about the open output stream.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputInfo {
    pub host: String,
    pub device: String,
    pub sample_rate: u32,
    pub channels: u16,
    pub sample_format: String,
    /// `None` when the device default buffer size is in use.
    pub requested_buffer_frames: Option<u32>,
}

/// The running engine. Dropping it stops audio and joins its threads.
pub struct Engine {
    commands: Mutex<rtrb::Producer<EngineCommand>>,
    shared: Arc<Shared>,
    info: OutputInfo,
    stop: Arc<AtomicBool>,
    shutdown: Option<mpsc::Sender<()>>,
    audio_thread: Option<JoinHandle<()>>,
    gc_thread: Option<JoinHandle<()>>,
}

impl std::fmt::Debug for Engine {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Engine").field("info", &self.info).finish()
    }
}

impl Engine {
    /// Opens the default output device and starts rendering.
    pub fn start(config: OutputConfig) -> Result<Self, EngineError> {
        let (ready_tx, ready_rx) = mpsc::channel::<Result<(OutputInfo, EngineLink), EngineError>>();
        let (shutdown_tx, shutdown_rx) = mpsc::channel::<()>();

        // cpal streams are not `Send` on every platform, so the stream lives and dies on its
        // own thread. This thread only waits; the callback runs on the backend's audio thread.
        let audio_thread = std::thread::Builder::new()
            .name("lumindeck-output".into())
            .spawn(move || match open_stream(config) {
                Ok((stream, info, link)) => {
                    if ready_tx.send(Ok((info, link))).is_ok() {
                        let _ = shutdown_rx.recv();
                    }
                    drop(stream);
                }
                Err(e) => {
                    let _ = ready_tx.send(Err(e));
                }
            })
            .map_err(|e| EngineError::Thread(e.to_string()))?;

        let (info, link) = ready_rx
            .recv()
            .map_err(|_| EngineError::Thread("audio thread exited during start".into()))??;

        let stop = Arc::new(AtomicBool::new(false));
        let gc_thread = spawn_garbage_collector(link.garbage, stop.clone())?;
        Ok(Self {
            commands: Mutex::new(link.commands),
            shared: link.shared,
            info,
            stop,
            shutdown: Some(shutdown_tx),
            audio_thread: Some(audio_thread),
            gc_thread: Some(gc_thread),
        })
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
            | EngineCommand::SetPitch { deck, .. }
            | EngineCommand::ScratchGrab { deck }
            | EngineCommand::ScratchMove { deck, .. }
            | EngineCommand::ScratchRelease { deck } => Some(*deck),
            EngineCommand::Mixer(change) => change.deck(),
            EngineCommand::ResetCounters => None,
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
        self.shared.counters.stats()
    }

    /// Nanoseconds since the engine started, on the same clock as deck timestamps.
    pub fn now_ns(&self) -> u64 {
        self.shared.nanos_since_start(Instant::now())
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(tx) = self.shutdown.take() {
            let _ = tx.send(());
        }
        if let Some(t) = self.audio_thread.take() {
            let _ = t.join();
        }
        if let Some(t) = self.gc_thread.take() {
            let _ = t.join();
        }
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

fn open_stream(
    config: OutputConfig,
) -> Result<(cpal::Stream, OutputInfo, EngineLink), EngineError> {
    let host = cpal::default_host();
    let device = host.default_output_device().ok_or(EngineError::NoDevice)?;
    let supported = device
        .default_output_config()
        .map_err(|e| EngineError::Config(e.to_string()))?;
    let sample_format = supported.sample_format();
    let requested = config
        .buffer_frames
        .filter(|&frames| match supported.buffer_size() {
            SupportedBufferSize::Range { min, max } => (*min..=*max).contains(&frames),
            SupportedBufferSize::Unknown => false,
        });
    let mut stream_config: StreamConfig = supported.into();
    stream_config.buffer_size = requested.map_or(BufferSize::Default, BufferSize::Fixed);

    let (renderer, link) = create(stream_config.sample_rate);
    let counters = &link.shared.counters;
    counters
        .channels
        .store(u32::from(stream_config.channels), Ordering::Relaxed);
    counters
        .requested_buffer_frames
        .store(requested.unwrap_or(0), Ordering::Relaxed);

    let shared = link.shared.clone();
    let stream = match sample_format {
        SampleFormat::F32 => build::<f32>(&device, &stream_config, renderer, shared),
        SampleFormat::I16 => build::<i16>(&device, &stream_config, renderer, shared),
        SampleFormat::I32 => build::<i32>(&device, &stream_config, renderer, shared),
        SampleFormat::U16 => build::<u16>(&device, &stream_config, renderer, shared),
        SampleFormat::F64 => build::<f64>(&device, &stream_config, renderer, shared),
        other => return Err(EngineError::SampleFormat(other.to_string())),
    }?;
    stream
        .play()
        .map_err(|e| EngineError::Stream(e.to_string()))?;

    let info = OutputInfo {
        host: host.id().name().to_string(),
        device: device
            .description()
            .map(|d| d.name().to_string())
            .unwrap_or_else(|_| "Unknown device".into()),
        sample_rate: stream_config.sample_rate,
        channels: stream_config.channels,
        sample_format: sample_format.to_string(),
        requested_buffer_frames: requested,
    };
    Ok((stream, info, link))
}

/// Everything the data callback owns. All buffers are allocated before the stream starts.
struct Callback {
    renderer: Renderer,
    shared: Arc<Shared>,
    scratch: Box<[f32]>,
    timer: CallbackTimer,
    channels: usize,
    rate: u32,
}

impl Callback {
    fn run<T: SizedSample + FromSample<f32>>(&mut self, data: &mut [T], info: &OutputCallbackInfo) {
        let start = Instant::now();
        let ts = info.timestamp();
        let latency = ts
            .playback
            .checked_duration_since(ts.callback)
            .map_or(0, |d| u64::try_from(d.as_nanos()).unwrap_or(0));
        self.shared
            .counters
            .output_latency_ns
            .store(latency, Ordering::Relaxed);
        let channels = self.channels;
        let frames_total = data.len() / channels;
        let mut heard_at = self.shared.nanos_since_start(start) + latency;
        for block in data.chunks_mut(MAX_BLOCK_FRAMES * channels) {
            let frames = block.len() / channels;
            let stereo = &mut self.scratch[..frames * 2];
            self.renderer.process(stereo, heard_at);
            let (pairs, _) = stereo.as_chunks::<2>();
            for (out, [left, right]) in block.chunks_exact_mut(channels).zip(pairs) {
                for (ch, sample) in out.iter_mut().enumerate() {
                    let value = match ch {
                        0 => *left,
                        1 => *right,
                        _ => 0.0,
                    };
                    *sample = T::from_sample(value);
                }
            }
            heard_at += frames as u64 * 1_000_000_000 / u64::from(self.rate.max(1));
        }
        self.timer
            .record(&self.shared.counters, start, frames_total, self.rate);
    }
}

fn build<T>(
    device: &Device,
    config: &StreamConfig,
    renderer: Renderer,
    shared: Arc<Shared>,
) -> Result<cpal::Stream, EngineError>
where
    T: SizedSample + FromSample<f32>,
{
    let error_shared = shared.clone();
    let mut callback = Callback {
        rate: renderer.sample_rate(),
        renderer,
        shared,
        scratch: vec![0.0f32; MAX_BLOCK_FRAMES * 2].into_boxed_slice(),
        timer: CallbackTimer::default(),
        channels: usize::from(config.channels).max(1),
    };

    let data_callback = move |data: &mut [T], info: &OutputCallbackInfo| {
        #[cfg(feature = "alloc-guard")]
        assert_no_alloc::assert_no_alloc(|| callback.run(data, info));
        #[cfg(not(feature = "alloc-guard"))]
        callback.run(data, info);
    };

    let error_callback = move |err: cpal::Error| {
        let counters = &error_shared.counters;
        if err.kind() == ErrorKind::Xrun {
            counters.backend_xruns.fetch_add(1, Ordering::Relaxed);
        } else {
            counters.stream_errors.fetch_add(1, Ordering::Relaxed);
        }
    };

    device
        .build_output_stream(*config, data_callback, error_callback, None)
        .map_err(|e| EngineError::Stream(e.to_string()))
}
