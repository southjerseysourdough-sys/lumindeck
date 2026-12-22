//! Plays through the real output device for a while and reports dropouts.
//!
//! `cargo run --release -p lumindeck-engine --example soak -- [minutes] [--tone] [--exclusive] [--device NAME] [--buffer MS] [--key-lock]`
//! `--list` prints the output devices and exits. NAME is any part of a listed name.
//!
//! By default it plays digital silence through the full render path (the work done per sample is
//! the same as for music), so it can run unattended. `--tone` plays a quiet 440 Hz sine instead.
//! `--key-lock` stretches both decks; stretching silence is free, so it plays the sine far below
//! hearing (master at the minimum) instead of silence.
//! Exits with status 1 unless the engine stayed healthy (see `EngineStats::healthy`): no overrun,
//! driver xrun or stream error, and no gap between callbacks longer than the audio queued in the
//! device. Late callbacks are printed as scheduling jitter.

use std::process::ExitCode;
use std::sync::Arc;
use std::time::{Duration, Instant};

use lumindeck_engine::track::TrackWriter;
use lumindeck_engine::{
    Engine, EngineCommand, MixerControl, OutputConfig, OutputMode, TrackBuffer, output_devices,
};

fn track(rate: u32, seconds: u32, tone: bool) -> Arc<TrackBuffer> {
    let frames = (rate * seconds) as usize;
    let buffer = Arc::new(TrackBuffer::new(rate, frames));
    let mut writer = TrackWriter::new(buffer.clone());
    let second: Vec<f32> = (0..rate)
        .flat_map(|i| {
            let v = if tone {
                (i as f32 * 440.0 * std::f32::consts::TAU / rate as f32).sin() * 0.05
            } else {
                0.0
            };
            [v, v]
        })
        .collect();
    for _ in 0..seconds {
        writer.push_interleaved(&second);
    }
    writer.finish();
    buffer
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let minutes: f64 = args.iter().find_map(|a| a.parse().ok()).unwrap_or(5.0);
    let key_lock = args.iter().any(|a| a == "--key-lock");
    let tone = key_lock || args.iter().any(|a| a == "--tone");
    let value = |flag: &str| {
        args.iter()
            .position(|a| a == flag)
            .and_then(|i| args.get(i + 1))
    };
    let devices = match output_devices() {
        Ok(devices) => devices,
        Err(e) => {
            eprintln!("{e}");
            return ExitCode::FAILURE;
        }
    };
    if args.iter().any(|a| a == "--list") {
        for d in devices {
            let mark = if d.is_default { "*" } else { " " };
            println!("{mark} {}  exclusive: {:?}", d.name, d.exclusive);
        }
        return ExitCode::SUCCESS;
    }
    let device = match value("--device") {
        Some(name) => match devices.into_iter().find(|d| d.name.contains(name.as_str())) {
            Some(d) => Some(d.id),
            None => {
                eprintln!("No output device matches {name}");
                return ExitCode::FAILURE;
            }
        },
        None => None,
    };
    let config = OutputConfig {
        device,
        mode: if args.iter().any(|a| a == "--exclusive") {
            OutputMode::Exclusive
        } else {
            OutputMode::Shared
        },
        buffer_ms: value("--buffer").and_then(|v| v.parse().ok()).unwrap_or(5),
    };

    let engine = match Engine::start(config) {
        Ok(e) => e,
        Err(e) => {
            eprintln!("Could not start the engine: {e}");
            return ExitCode::FAILURE;
        }
    };
    let info = engine.info().clone();
    println!(
        "Output: {} / {} at {} Hz, {} ch, {}, fixed buffer {:?}",
        info.host,
        info.device,
        info.sample_rate,
        info.channels,
        info.sample_format,
        info.requested_buffer_frames
    );
    let seconds = (minutes * 60.0).ceil() as u32 + 5;
    let send = |c| engine.send(c).map_err(|e| eprintln!("{e}")).is_ok();
    if key_lock && !send(EngineCommand::Mixer(MixerControl::Master { db: -60.0 })) {
        return ExitCode::FAILURE;
    }
    // Both decks share it: half an hour at 96 kHz is 1.4 GB.
    let track = track(info.sample_rate, seconds, tone);
    for deck in 0..2 {
        if key_lock
            && !(send(EngineCommand::KeyLock { deck, on: true })
                && send(EngineCommand::SetPitch { deck, ratio: 0.97 }))
        {
            return ExitCode::FAILURE;
        }
        if !(send(EngineCommand::Load {
            deck,
            track: track.clone(),
        }) && send(EngineCommand::Play { deck }))
        {
            return ExitCode::FAILURE;
        }
    }
    // Let the stream settle, then measure from a clean slate.
    std::thread::sleep(Duration::from_secs(2));
    let _ = engine.send(EngineCommand::ResetCounters);

    let start = Instant::now();
    let total = Duration::from_secs_f64(minutes * 60.0);
    while start.elapsed() < total {
        std::thread::sleep(Duration::from_secs(10).min(total.saturating_sub(start.elapsed())));
        let s = engine.stats();
        println!(
            "{:>6.0}s  buffer {:>4}  avg load {:>5.2}%  peak {:>6.2}%  overruns {}  late {}  worst gap {:.1} ms  xruns {}  errors {}  latency {:.1} ms",
            start.elapsed().as_secs_f64(),
            s.buffer_frames,
            s.average_load * 100.0,
            s.peak_load * 100.0,
            s.overruns,
            s.late_callbacks,
            s.worst_gap_ms,
            s.backend_xruns,
            s.stream_errors,
            s.output_latency_ms
        );
    }
    let s = engine.stats();
    println!(
        "Done: {} callbacks in {:.1} minutes. overruns {}, xruns {}, errors {}, late {}, worst gap {:.1} ms vs {:.1} ms queued: {}",
        s.callbacks,
        minutes,
        s.overruns,
        s.backend_xruns,
        s.stream_errors,
        s.late_callbacks,
        s.worst_gap_ms,
        s.queued_ms(),
        if s.healthy() { "PASS" } else { "FAIL" }
    );
    if s.healthy() {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}
