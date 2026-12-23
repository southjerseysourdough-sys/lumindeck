//! Long-run timing of the optimized render path against the real-time deadline.
//! Run with `cargo test --release -p lumindeck-engine --test deadline -- --nocapture`.

#![cfg(not(debug_assertions))]
#![allow(clippy::unwrap_used, clippy::expect_used)] // test helpers may fail loudly

use std::sync::Arc;
use std::time::{Duration, Instant};

use lumindeck_engine::renderer::{EngineCommand, create};
use lumindeck_engine::track::TrackWriter;
use lumindeck_engine::{FxKind, MixerControl, TrackBuffer};

const RATE: u32 = 48_000;
const BLOCK: usize = 256;

fn sine_track(seconds: usize) -> Arc<TrackBuffer> {
    let buffer = Arc::new(TrackBuffer::new(RATE, seconds * RATE as usize));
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
fn ten_minutes_of_blocks_meet_the_deadline() {
    render_minutes(10, false, false);
}

#[test]
fn ten_minutes_with_key_lock_on_both_decks_meet_the_deadline() {
    render_minutes(10, true, false);
}

/// The stylus reads the most of the track when the record is fast.
#[test]
fn a_minute_of_the_fastest_scratching_on_both_decks_meets_the_deadline() {
    render_minutes(1, false, true);
}

/// Renders minutes of audio in 256-frame blocks with two decks playing, effects and a recording, and checks every
/// block against its deadline.
fn render_minutes(minutes: usize, key_lock: bool, scratch: bool) {
    // Same priority as the real audio thread. Without it Windows moves a long test to its slower
    // cores and interrupts it for milliseconds, which says nothing about the engine.
    let priority =
        audio_thread_priority::promote_current_thread_to_real_time(BLOCK as u32, RATE).ok();
    let (mut renderer, mut link) = create(RATE);
    link.commands
        .push(EngineCommand::Load {
            deck: 0,
            track: sine_track(600),
        })
        .unwrap();
    link.commands
        .push(EngineCommand::Load {
            deck: 1,
            track: sine_track(600),
        })
        .unwrap();
    for deck in 0..2 {
        link.commands
            .push(EngineCommand::KeyLock { deck, on: key_lock })
            .unwrap();
        link.commands
            .push(EngineCommand::SetPitch { deck, ratio: 0.97 })
            .unwrap();
    }
    link.commands
        .push(EngineCommand::Record { on: true })
        .unwrap();
    // Every unit works on both decks, with the effects that take the most time.
    for (unit, kind) in [FxKind::Reverb, FxKind::Phaser].into_iter().enumerate() {
        link.commands
            .push(EngineCommand::Mixer(MixerControl::FxKind { unit, kind }))
            .unwrap();
        link.commands
            .push(EngineCommand::Mixer(MixerControl::FxOn { unit, on: true }))
            .unwrap();
        for deck in 0..2 {
            link.commands
                .push(EngineCommand::Mixer(MixerControl::FxDeck {
                    unit,
                    deck,
                    on: true,
                }))
                .unwrap();
        }
    }
    link.commands.push(EngineCommand::Play { deck: 0 }).unwrap();
    link.commands.push(EngineCommand::Play { deck: 1 }).unwrap();

    let mut out = vec![0.0f32; BLOCK * 2];
    let deadline = Duration::from_secs_f64(BLOCK as f64 / f64::from(RATE));
    let blocks = minutes * 60 * RATE as usize / BLOCK;
    let mut worst = Duration::ZERO;
    let mut total = Duration::ZERO;
    let mut missed = 0usize;
    for block in 0..blocks {
        if scratch && block > 100 && block % 20 == 0 {
            // 0.6 s of music at up to six times the speed, out and back.
            let reach = if block % 40 == 0 { 28_800.0 } else { -28_800.0 };
            for deck in 0..2 {
                link.commands
                    .push(EngineCommand::ScratchStroke {
                        deck,
                        reach,
                        frames: 7_200.0,
                    })
                    .unwrap();
            }
        }
        let start = Instant::now();
        renderer.process(&mut out, 0);
        let took = start.elapsed();
        total += took;
        worst = worst.max(took);
        if took > deadline {
            missed += 1;
        }
        // Not timed: another thread does this.
        while link.tape.pop().is_ok() {}
    }
    if let Some(handle) = priority {
        audio_thread_priority::demote_current_thread_from_real_time(handle).ok();
    }
    let average = total / blocks as u32;
    println!(
        "key lock {key_lock}, scratch {scratch}: blocks {blocks}, deadline {deadline:?}, average {average:?} ({:.2} %), worst {worst:?}, missed {missed}",
        average.as_secs_f64() / deadline.as_secs_f64() * 100.0
    );
    assert!(link.shared.decks[0].snapshot().playing);
    // A missed block here can only come from the OS preempting the test thread, so allow a
    // handful; the average must leave a wide margin.
    assert!(missed <= 3, "{missed} blocks missed the deadline");
    assert!(
        average < deadline / 4,
        "average {average:?} is too close to {deadline:?}"
    );
}
