//! Real-time guarantees of the render path: no allocation, and a comfortable margin against the
//! buffer deadline over a long run.
//!
//! The global allocator below aborts the test process if anything allocates inside an
//! `assert_no_alloc` scope (debug builds).

use std::sync::Arc;
use std::time::{Duration, Instant};

use assert_no_alloc::{AllocDisabler, assert_no_alloc};
use lumindeck_engine::TrackBuffer;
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
    assert_no_alloc(|| {
        for _ in 0..200 {
            renderer.process(&mut out, 0);
        }
    });
    // The unloaded track came back for freeing off the audio thread.
    assert!(link.garbage.pop().is_ok());
}

/// Renders 10 minutes of audio in 256-frame blocks with two decks playing and checks every
/// block against its deadline. Release builds are expected to use well under 5 % of it.
#[test]
fn ten_minutes_of_blocks_meet_the_deadline() {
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
    link.commands.push(EngineCommand::Play { deck: 0 }).unwrap();
    link.commands.push(EngineCommand::Play { deck: 1 }).unwrap();

    let mut out = vec![0.0f32; BLOCK * 2];
    let deadline = Duration::from_secs_f64(BLOCK as f64 / f64::from(RATE));
    let blocks = 600 * RATE as usize / BLOCK;
    let mut worst = Duration::ZERO;
    let mut total = Duration::ZERO;
    let mut missed = 0usize;
    for _ in 0..blocks {
        let start = Instant::now();
        renderer.process(&mut out, 0);
        let took = start.elapsed();
        total += took;
        worst = worst.max(took);
        if took > deadline {
            missed += 1;
        }
    }
    let average = total / blocks as u32;
    println!(
        "blocks {blocks}, deadline {deadline:?}, average {average:?} ({:.2} %), worst {worst:?}, missed {missed}",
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
