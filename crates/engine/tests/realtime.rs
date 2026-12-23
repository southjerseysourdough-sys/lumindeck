//! The render path never allocates. The global allocator below aborts the test process if anything
//! allocates inside an `assert_no_alloc` scope. `assert_no_alloc` is compiled out of release
//! builds, so this test runs in debug builds only.

#![cfg(debug_assertions)]
#![allow(clippy::unwrap_used, clippy::expect_used)] // test helpers may fail loudly

use std::sync::Arc;

use assert_no_alloc::{AllocDisabler, assert_no_alloc};
use lumindeck_engine::TrackBuffer;
use lumindeck_engine::mixer::{Band, Curve, MixerControl, PhonesOutput, Side};
use lumindeck_engine::renderer::{EngineCommand, create};
use lumindeck_engine::track::TrackWriter;

#[global_allocator]
static ALLOCATOR: AllocDisabler = AllocDisabler;

const RATE: u32 = 48_000;
const BLOCK: usize = 256;

fn sine_track(seconds: usize) -> Arc<TrackBuffer> {
    let frames = seconds * RATE as usize;
    let buffer = Arc::new(TrackBuffer::new(RATE, frames));
    let mut writer = TrackWriter::new(buffer.clone());
    let chunk: Vec<f32> = (0..RATE as usize)
        .flat_map(|i| {
            let v = (i as f32 * 440.0 * std::f32::consts::TAU / RATE as f32).sin() * 0.5;
            [v, v]
        })
        .collect();
    for _ in 0..seconds {
        writer.push_interleaved(&chunk);
    }
    writer.finish();
    buffer
}

#[test]
fn render_and_commands_never_allocate() {
    let (mut renderer, mut link) = create(RATE);
    let a = sine_track(5);
    let b = sine_track(5);
    let beats: Vec<f64> = (0..10).map(|n| f64::from(n) * 0.5).collect();
    a.set_beats(&beats);
    b.set_beats(&beats);
    let mut out = vec![0.0f32; BLOCK * 2];

    link.commands
        .push(EngineCommand::Load { deck: 0, track: a })
        .unwrap();
    link.commands.push(EngineCommand::Play { deck: 0 }).unwrap();
    assert_no_alloc(|| {
        for _ in 0..200 {
            renderer.process(&mut out, 0);
        }
    });

    link.commands
        .push(EngineCommand::Seek {
            deck: 0,
            frame: 100_000.0,
        })
        .unwrap();
    link.commands
        .push(EngineCommand::Load { deck: 1, track: b })
        .unwrap();
    link.commands.push(EngineCommand::Play { deck: 1 }).unwrap();
    link.commands
        .push(EngineCommand::Pause { deck: 0 })
        .unwrap();
    link.commands
        .push(EngineCommand::Unload { deck: 1 })
        .unwrap();
    link.commands.push(EngineCommand::ResetCounters).unwrap();
    for command in [
        EngineCommand::SetPitch {
            deck: 0,
            ratio: 1.06,
        },
        EngineCommand::KeyLock { deck: 0, on: true },
        EngineCommand::KeyShift {
            deck: 0,
            semitones: 2,
        },
        EngineCommand::Bend {
            deck: 0,
            ratio: 0.96,
        },
        EngineCommand::HotCue {
            deck: 0,
            frame: 9_000.0,
            end: None,
            snap: false,
        },
        EngineCommand::Cue {
            deck: 0,
            snap: false,
        },
        EngineCommand::CueEnd { deck: 0 },
        EngineCommand::HotCue {
            deck: 0,
            frame: 9_000.0,
            end: Some(20_000.0),
            snap: true,
        },
        EngineCommand::Cue {
            deck: 0,
            snap: true,
        },
        EngineCommand::Motor {
            start: 0.2,
            brake: 0.5,
        },
        EngineCommand::Reverse { deck: 0, on: true },
        EngineCommand::Brake { deck: 0 },
        EngineCommand::Spinback { deck: 0 },
        EngineCommand::Reverse { deck: 0, on: false },
        EngineCommand::Play { deck: 0 },
        EngineCommand::Sync { deck: 0, on: true },
        EngineCommand::Sync { deck: 1, on: true },
        EngineCommand::SetLoop {
            deck: 0,
            start: 9_000.0,
            end: 10_000.0,
        },
        EngineCommand::ExitLoop { deck: 0 },
        EngineCommand::Reloop { deck: 0 },
        EngineCommand::Jump {
            deck: 0,
            frames: 300.0,
        },
        EngineCommand::Roll {
            deck: 0,
            start: 9_000.0,
            end: 9_700.0,
        },
        EngineCommand::EndRoll { deck: 0 },
        EngineCommand::Reloop { deck: 0 },
        EngineCommand::ScratchGrab { deck: 0 },
        EngineCommand::ScratchMove {
            deck: 0,
            frames: -2400.0,
        },
        EngineCommand::ScratchRelease { deck: 0 },
        EngineCommand::ScratchStroke {
            deck: 0,
            reach: -12_000.0,
            frames: 6_000.0,
        },
    ] {
        link.commands.push(command).unwrap();
    }
    for control in [
        MixerControl::Crossfader { position: 0.5 },
        MixerControl::Curve { curve: Curve::Cut },
        MixerControl::Trim { deck: 0, db: 3.0 },
        MixerControl::Fader {
            deck: 0,
            level: 0.5,
        },
        MixerControl::Assignment {
            deck: 0,
            side: Side::B,
        },
        MixerControl::Eq {
            deck: 0,
            band: Band::Mid,
            db: 6.0,
        },
        MixerControl::Kill {
            deck: 0,
            band: Band::Low,
            on: true,
        },
        MixerControl::Filter {
            deck: 0,
            position: 0.4,
        },
        MixerControl::Master { db: -2.0 },
        MixerControl::Cue { deck: 0, on: true },
        MixerControl::PhonesOutput {
            output: PhonesOutput::Split,
        },
        MixerControl::PhonesMix { mix: 0.5 },
        MixerControl::PhonesLevel { db: -6.0 },
    ] {
        link.commands.push(EngineCommand::Mixer(control)).unwrap();
    }
    assert_no_alloc(|| {
        for _ in 0..200 {
            renderer.process(&mut out, 0);
        }
    });
    // The unloaded track came back for freeing off the audio thread.
    assert!(link.garbage.pop().is_ok());
}
