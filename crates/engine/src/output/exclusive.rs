//! Exclusive-mode output: Lumindeck owns the device and sets the buffer, so there is no Windows
//! mixer in the path. The device signals an event once per period; this thread then fills the
//! buffer that plays after the one now starting, so audio is heard about one period later.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use audio_thread_priority::{
    demote_current_thread_from_real_time, promote_current_thread_to_real_time,
};
use wasapi::{
    AudioClient, AudioClock, AudioRenderClient, Device, DeviceEnumerator, Direction, Handle,
    SampleType, StreamMode, WasapiError, WaveFormat, calculate_period_100ns, initialize_mta,
};

use super::block::{BlockRenderer, guarded};
use super::{EngineError, OutputConfig, OutputInfo, OutputMode};
use crate::renderer::{EngineLink, create};

/// Rates tried after the device's own, which comes first so loaded tracks stay usable.
const FALLBACK_RATES: [u32; 2] = [48_000, 44_100];
const HNS_PER_MS: i64 = 10_000;
/// More queued audio than this beyond three periods means the driver asks for data faster than it
/// plays it, so some of it is being lost.
const QUEUE_SLACK_SECONDS: f64 = 0.05;
/// How long to wait for one device event, and how many misses in a row mean the device is gone.
const EVENT_TIMEOUT_MS: u32 = 100;
const MAX_MISSED_EVENTS: u32 = 20;

// AUDCLNT_E_* codes from audioclient.h.
const DEVICE_INVALIDATED: u32 = 0x8889_0004;
const UNSUPPORTED_FORMAT: u32 = 0x8889_0008;
const DEVICE_IN_USE: u32 = 0x8889_000A;
const EXCLUSIVE_NOT_ALLOWED: u32 = 0x8889_000E;
const SERVICE_NOT_RUNNING: u32 = 0x8889_0010;
const BUFFER_NOT_ALIGNED: u32 = 0x8889_0019;
const INVALID_PERIOD: u32 = 0x8889_0020;

fn code(error: &WasapiError) -> Option<u32> {
    match error {
        WasapiError::Windows(e) => Some(e.code().0.cast_unsigned()),
        _ => None,
    }
}

/// Turns the refusals a user can act on into plain words.
fn explain(error: WasapiError) -> EngineError {
    match code(&error) {
        Some(DEVICE_IN_USE) => EngineError::DeviceInUse,
        Some(EXCLUSIVE_NOT_ALLOWED) => EngineError::ExclusiveNotAllowed,
        Some(UNSUPPORTED_FORMAT) => EngineError::ExclusiveUnsupported,
        Some(DEVICE_INVALIDATED) => EngineError::DeviceMissing,
        Some(SERVICE_NOT_RUNNING) => EngineError::ServiceDown,
        _ => EngineError::Stream(error.to_string()),
    }
}

/// How samples are laid out in the device buffer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Encoding {
    F32,
    /// Also carries 24-bit audio, which sits in the top bits.
    I32,
    I24,
    I16,
}

impl Encoding {
    fn bytes(self) -> usize {
        match self {
            Self::F32 | Self::I32 => 4,
            Self::I24 => 3,
            Self::I16 => 2,
        }
    }
}

/// Writes samples in the device's layout, dithering when that layout is 16-bit.
struct Encoder {
    encoding: Encoding,
    noise: u32,
}

impl Encoder {
    fn new(encoding: Encoding) -> Self {
        Self {
            encoding,
            noise: 0x9E37_79B9,
        }
    }

    /// Uniform noise in [-0.5, 0.5) (xorshift).
    #[inline]
    fn random(&mut self) -> f32 {
        self.noise ^= self.noise << 13;
        self.noise ^= self.noise >> 17;
        self.noise ^= self.noise << 5;
        (f64::from(self.noise) / 4_294_967_296.0 - 0.5) as f32
    }

    #[inline]
    fn write(&mut self, sample: f32, out: &mut [u8]) {
        let sample = sample.clamp(-1.0, 1.0);
        match self.encoding {
            Encoding::F32 => out.copy_from_slice(&sample.to_le_bytes()),
            Encoding::I32 => out.copy_from_slice(&to_i32(sample).to_le_bytes()),
            Encoding::I24 => out.copy_from_slice(&to_i32(sample).to_le_bytes()[1..]),
            Encoding::I16 => {
                // Triangular dither keeps fades and quiet passages free of rounding distortion.
                // Digital silence stays silent. The cast saturates at full scale.
                let dither = if sample == 0.0 {
                    0.0
                } else {
                    self.random() + self.random()
                };
                let value = (sample * f32::from(i16::MAX) + dither).round() as i16;
                out.copy_from_slice(&value.to_le_bytes());
            }
        }
    }
}

fn to_i32(sample: f32) -> i32 {
    (f64::from(sample) * f64::from(i32::MAX)).round() as i32
}

/// Sample layouts in order of preference: container bits, valid bits, type.
const LAYOUTS: [(usize, usize, SampleType, Encoding, &str); 5] = [
    (32, 32, SampleType::Float, Encoding::F32, "f32"),
    (32, 32, SampleType::Int, Encoding::I32, "i32"),
    (32, 24, SampleType::Int, Encoding::I32, "i24 in 32"),
    (24, 24, SampleType::Int, Encoding::I24, "i24"),
    (16, 16, SampleType::Int, Encoding::I16, "i16"),
];

struct Negotiated {
    format: WaveFormat,
    encoding: Encoding,
    name: &'static str,
    rate: u32,
    channels: u16,
}

/// The best format the device takes in exclusive mode, starting from its own rate and channels.
fn negotiate(device: &Device, client: &AudioClient) -> Option<Negotiated> {
    let own = device.get_device_format().ok();
    let own_rate = own.as_ref().map(WaveFormat::get_samplespersec);
    let own_channels = own.as_ref().map(WaveFormat::get_nchannels);
    for rate in own_rate.into_iter().chain(FALLBACK_RATES) {
        for channels in own_channels.into_iter().filter(|&c| c > 2).chain([2]) {
            for (store, valid, kind, encoding, name) in LAYOUTS {
                let wanted = WaveFormat::new(
                    store,
                    valid,
                    kind,
                    rate as usize,
                    usize::from(channels),
                    None,
                );
                if let Ok(format) = client.is_supported_exclusive_with_quirks(&wanted) {
                    return Some(Negotiated {
                        format,
                        encoding,
                        name,
                        rate,
                        channels,
                    });
                }
            }
        }
    }
    None
}

/// What a device offers in exclusive mode.
#[derive(Debug, Clone, Copy)]
pub(super) struct Support {
    pub sample_rate: u32,
    pub min_buffer_ms: u32,
}

pub(super) fn probe(device: &Device) -> Option<Support> {
    let client = device.get_iaudioclient().ok()?;
    let negotiated = negotiate(device, &client)?;
    let (_, min_period) = client.get_device_period().ok()?;
    Some(Support {
        sample_rate: negotiated.rate,
        min_buffer_ms: u32::try_from((min_period + HNS_PER_MS - 1) / HNS_PER_MS).ok()?,
    })
}

pub(super) struct ExclusiveStream {
    client: AudioClient,
    render: AudioRenderClient,
    clock: AudioClock,
    clock_hz: f64,
    event: Handle,
    blocks: BlockRenderer,
    bytes: Box<[u8]>,
    encoder: Encoder,
    channels: usize,
    rate: u32,
    frames: u32,
    /// Frames handed to the device so far, on the device clock's scale.
    written: f64,
    last_start: Option<Instant>,
}

/// Opens the device with a period of `buffer_ms` or the device minimum, following the documented recovery steps when the
/// driver wants a different alignment.
fn initialize(
    device: &Device,
    client: AudioClient,
    negotiated: &Negotiated,
    buffer_ms: u32,
) -> Result<AudioClient, WasapiError> {
    let format = &negotiated.format;
    let start = |mut client: AudioClient, period_hns: i64| {
        let mode = StreamMode::EventsExclusive { period_hns };
        let result = client.initialize_client(format, Direction::Render, mode, None);
        (client, result)
    };
    let (_, min_period) = client.get_device_period()?;
    let wanted = i64::from(buffer_ms) * HNS_PER_MS;
    let min_whole_ms = (min_period + HNS_PER_MS - 1) / HNS_PER_MS * HNS_PER_MS;
    let period = wanted.max(min_whole_ms);
    let (client, result) = start(client, period);
    let Err(error) = result else {
        return Ok(client);
    };
    let retry = match code(&error) {
        Some(BUFFER_NOT_ALIGNED) => {
            let aligned = i64::from(client.get_buffer_size()?);
            calculate_period_100ns(aligned, i64::from(negotiated.rate))
        }
        Some(INVALID_PERIOD) => client.get_device_period()?.0,
        _ => return Err(error),
    };
    // A client that failed to initialize cannot be reused.
    drop(client);
    let (client, result) = start(device.get_iaudioclient()?, retry);
    result.map(|()| client)
}

/// Opens and starts the device. Call on the thread that will [`run`](ExclusiveStream::run) it.
pub(super) fn open(
    config: &OutputConfig,
) -> Result<(ExclusiveStream, OutputInfo, EngineLink), EngineError> {
    if initialize_mta().is_err() {
        return Err(EngineError::Thread("Windows audio is unavailable".into()));
    }
    let enumerator = DeviceEnumerator::new().map_err(explain)?;
    let device = match &config.device {
        Some(id) => enumerator
            .get_device(id)
            .map_err(|_| EngineError::DeviceMissing)?,
        None => enumerator
            .get_default_device(Direction::Render)
            .map_err(|_| EngineError::NoDevice)?,
    };
    let client = device.get_iaudioclient().map_err(explain)?;
    let negotiated = negotiate(&device, &client).ok_or(EngineError::ExclusiveUnsupported)?;
    let client = initialize(&device, client, &negotiated, config.buffer_ms).map_err(explain)?;

    let Negotiated { rate, channels, .. } = negotiated;
    let frames = client.get_buffer_size().map_err(explain)?;
    let event = client.set_get_eventhandle().map_err(explain)?;
    let render = client.get_audiorenderclient().map_err(explain)?;
    let clock = client.get_audioclock().map_err(explain)?;
    let clock_hz = clock.get_frequency().map_err(explain)? as f64;

    let (renderer, link) = create(rate);
    let counters = &link.shared.counters;
    counters
        .channels
        .store(u32::from(channels), Ordering::Relaxed);
    counters
        .requested_buffer_frames
        .store(frames, Ordering::Relaxed);

    let frame_bytes = negotiated.encoding.bytes() * usize::from(channels);
    let stream = ExclusiveStream {
        blocks: BlockRenderer::new(renderer, link.shared.clone()),
        // Zero is silence in every layout.
        bytes: vec![0; frames as usize * frame_bytes].into_boxed_slice(),
        client,
        render,
        clock,
        clock_hz,
        event,
        encoder: Encoder::new(negotiated.encoding),
        channels: usize::from(channels),
        rate,
        frames,
        written: f64::from(frames),
        last_start: None,
    };
    // The device starts on a buffer of silence while the first real one is rendered.
    stream
        .render
        .write_to_device(&stream.bytes, None)
        .map_err(explain)?;
    stream.client.start_stream().map_err(explain)?;

    let info = OutputInfo {
        host: "WASAPI".into(),
        device: device
            .get_friendlyname()
            .unwrap_or_else(|_| "Unknown device".into()),
        mode: OutputMode::Exclusive,
        sample_rate: rate,
        channels,
        sample_format: negotiated.name.into(),
        requested_buffer_frames: Some(frames),
    };
    Ok((stream, info, link))
}

impl ExclusiveStream {
    /// Feeds the device until `stop` is set or the device goes away.
    pub(super) fn run(mut self, stop: &AtomicBool) {
        // Without the promotion audio still plays, only with less protection from other work.
        let priority = promote_current_thread_to_real_time(self.frames, self.rate).ok();
        let mut missed = 0;
        while !stop.load(Ordering::Acquire) {
            let alive = if self.event.wait_for_event(EVENT_TIMEOUT_MS).is_ok() {
                missed = 0;
                guarded(|| self.fill()).is_ok()
            } else {
                missed += 1;
                missed < MAX_MISSED_EVENTS
            };
            if !alive {
                let counters = &self.blocks.shared.counters;
                counters.stream_errors.fetch_add(1, Ordering::Relaxed);
                break;
            }
        }
        let _ = self.client.stop_stream();
        if let Some(priority) = priority {
            let _ = demote_current_thread_from_real_time(priority);
        }
    }

    /// Renders and queues one period.
    fn fill(&mut self) -> Result<(), WasapiError> {
        let start = Instant::now();
        let latency_ns = self.latency_ns();
        self.count_starvation(start);
        let encoder = &mut self.encoder;
        let width = encoder.encoding.bytes();
        let frame_bytes = width * self.channels;
        let bytes = &mut self.bytes;
        self.blocks
            .run(start, latency_ns, self.frames as usize, |first, pairs| {
                let out = &mut bytes[first * frame_bytes..];
                for (frame, pair) in out.chunks_exact_mut(frame_bytes).zip(pairs) {
                    // Channels past the second stay at the silence they were created with.
                    for (sample, value) in frame.chunks_exact_mut(width).zip(pair) {
                        encoder.write(*value, sample);
                    }
                }
            });
        self.render.write_to_device(&self.bytes, None)?;
        self.written += f64::from(self.frames);
        Ok(())
    }

    /// Time until the next frame written is heard: what is queued, by the device's own clock.
    fn latency_ns(&mut self) -> u64 {
        let rate = f64::from(self.rate);
        let period = f64::from(self.frames);
        let queued = match self.clock.get_position() {
            Ok((position, _)) if self.clock_hz > 0.0 => {
                let played = position as f64 / self.clock_hz * rate;
                let queued = self.written - played;
                let fast = queued > 3.0 * period + QUEUE_SLACK_SECONDS * rate;
                if fast {
                    let errors = &self.blocks.shared.counters.stream_errors;
                    errors.fetch_add(1, Ordering::Relaxed);
                }
                if fast || queued < 0.0 {
                    // The count no longer matches the device; carry on from where it is now.
                    self.written = played + period;
                    period
                } else {
                    queued
                }
            }
            _ => period,
        };
        (queued / rate * 1.0e9) as u64
    }

    /// The device holds two periods at most, so a longer wait than that was heard as a dropout.
    fn count_starvation(&mut self, start: Instant) {
        if let Some(last) = self.last_start.replace(start) {
            let gap = start.saturating_duration_since(last).as_secs_f64();
            if gap > 2.0 * f64::from(self.frames) / f64::from(self.rate) {
                self.blocks
                    .shared
                    .counters
                    .backend_xruns
                    .fetch_add(1, Ordering::Relaxed);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn encoded(encoding: Encoding, sample: f32) -> Vec<u8> {
        let mut out = vec![0; encoding.bytes()];
        Encoder::new(encoding).write(sample, &mut out);
        out
    }

    #[test]
    fn samples_encode_to_full_scale_and_silence() {
        for encoding in [Encoding::F32, Encoding::I32, Encoding::I24, Encoding::I16] {
            assert!(encoded(encoding, 0.0).iter().all(|&b| b == 0));
            // Out-of-range input stops at full scale instead of wrapping round.
            assert_eq!(encoded(encoding, 1.5), encoded(encoding, 1.0));
            assert_eq!(encoded(encoding, -1.5), encoded(encoding, -1.0));
        }
        assert_eq!(encoded(Encoding::F32, 0.5), 0.5f32.to_le_bytes());
        assert_eq!(encoded(Encoding::I24, 1.0), [0xFF, 0xFF, 0x7F]);
        assert_eq!(encoded(Encoding::I32, 1.0), i32::MAX.to_le_bytes());
    }

    #[test]
    fn packed_24_bit_keeps_the_sign_and_the_top_bits() {
        let bytes = encoded(Encoding::I24, -0.5);
        let value = i32::from_le_bytes([0, bytes[0], bytes[1], bytes[2]]) >> 8;
        assert!((value + (1 << 22)).abs() <= 1, "{value}");
    }

    #[test]
    fn dither_preserves_levels_below_one_16_bit_step() {
        let mut encoder = Encoder::new(Encoding::I16);
        let quiet = 0.3 / f32::from(i16::MAX);
        let count = 100_000;
        let mut sum = 0i64;
        for _ in 0..count {
            let mut out = [0; 2];
            encoder.write(quiet, &mut out);
            let value = i16::from_le_bytes(out);
            assert!(value.abs() <= 1);
            sum += i64::from(value);
        }
        // Plain rounding would give 0; dither keeps the average at the true level.
        let mean = sum as f64 / f64::from(count);
        assert!((mean - 0.3).abs() < 0.01, "{mean}");
    }
}
