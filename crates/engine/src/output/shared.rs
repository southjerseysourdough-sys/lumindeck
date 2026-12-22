//! Shared-mode output through cpal: Windows mixes Lumindeck with other apps and picks the buffer.

use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Instant;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{
    Device, DeviceId, ErrorKind, FromSample, OutputCallbackInfo, SampleFormat, SizedSample,
    StreamConfig,
};

use super::block::{BlockRenderer, guarded};
use super::{EngineError, OutputConfig, OutputInfo, OutputMode};
use crate::renderer::{EngineLink, Renderer, Shared, create};

/// Turns the refusals a user can act on into plain words.
fn explain(error: cpal::Error) -> EngineError {
    match error.kind() {
        ErrorKind::DeviceBusy => EngineError::DeviceInUse,
        ErrorKind::DeviceNotAvailable => EngineError::DeviceMissing,
        ErrorKind::HostUnavailable => EngineError::ServiceDown,
        _ => EngineError::Stream(error.to_string()),
    }
}

pub(super) fn open(
    config: &OutputConfig,
) -> Result<(cpal::Stream, OutputInfo, EngineLink), EngineError> {
    let host = cpal::default_host();
    let device = match &config.device {
        Some(id) => host
            .device_by_id(&DeviceId::new(host.id(), id))
            .ok_or(EngineError::DeviceMissing)?,
        None => host.default_output_device().ok_or(EngineError::NoDevice)?,
    };
    let supported = device.default_output_config().map_err(explain)?;
    let sample_format = supported.sample_format();
    // The buffer stays at the default: WASAPI ignores requests for another in shared mode.
    let stream_config: StreamConfig = supported.into();

    let (renderer, link) = create(stream_config.sample_rate);
    link.shared
        .counters
        .channels
        .store(u32::from(stream_config.channels), Ordering::Relaxed);

    let shared = link.shared.clone();
    let stream = match sample_format {
        SampleFormat::F32 => build::<f32>(&device, &stream_config, renderer, shared),
        SampleFormat::I16 => build::<i16>(&device, &stream_config, renderer, shared),
        SampleFormat::I32 => build::<i32>(&device, &stream_config, renderer, shared),
        SampleFormat::U16 => build::<u16>(&device, &stream_config, renderer, shared),
        SampleFormat::F64 => build::<f64>(&device, &stream_config, renderer, shared),
        other => return Err(EngineError::SampleFormat(other.to_string())),
    }?;
    stream.play().map_err(explain)?;

    let info = OutputInfo {
        host: host.id().name().to_string(),
        device: device
            .description()
            .map(|d| d.name().to_string())
            .unwrap_or_else(|_| "Unknown device".into()),
        mode: OutputMode::Shared,
        sample_rate: stream_config.sample_rate,
        channels: stream_config.channels,
        sample_format: sample_format.to_string(),
        requested_buffer_frames: None,
    };
    Ok((stream, info, link))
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
    let channels = usize::from(config.channels).max(1);
    let mut blocks = BlockRenderer::new(renderer, shared);

    let data_callback = move |data: &mut [T], info: &OutputCallbackInfo| {
        guarded(|| {
            let start = Instant::now();
            let ts = info.timestamp();
            let latency = ts
                .playback
                .checked_duration_since(ts.callback)
                .map_or(0, |d| u64::try_from(d.as_nanos()).unwrap_or(0));
            let frames = data.len() / channels;
            blocks.run(start, latency, frames, |first, quads| {
                let out = &mut data[first * channels..];
                for (frame, quad) in out.chunks_exact_mut(channels).zip(quads) {
                    for (ch, sample) in frame.iter_mut().enumerate() {
                        *sample = T::from_sample(quad.get(ch).copied().unwrap_or(0.0));
                    }
                }
            });
        });
    };

    let error_callback = move |err: cpal::Error| {
        let counters = &error_shared.counters;
        match err.kind() {
            ErrorKind::Xrun => {
                counters.backend_xruns.fetch_add(1, Ordering::Relaxed);
            }
            // Usually only the Windows default moving to another device while this one plays on.
            // If audio really stopped, the missing callbacks show it.
            ErrorKind::DeviceChanged | ErrorKind::StreamInvalidated => {}
            _ => {
                counters.stream_errors.fetch_add(1, Ordering::Relaxed);
            }
        }
    };

    device
        .build_output_stream(*config, data_callback, error_callback, None)
        .map_err(explain)
}
