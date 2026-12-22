//! Key, timing and real-time checks on the vendored stretcher.

use lumindeck_stretch::{Stretch, cpp_allocations};

const RATE: usize = 48_000;
const BLOCK: usize = 144;

fn stretcher() -> Stretch {
    Stretch::new(RATE * 120 / 1000, RATE * 30 / 1000)
}

/// Plays `source` (mono, by frame) at `speed` with input fed so that output frame `n` carries the
/// source at `n * speed`, the way the engine does it.
fn play(s: &mut Stretch, source: impl Fn(isize) -> f32, speed: f64, frames: usize) -> Vec<f32> {
    let lead = s.input_latency() as f64 + s.output_latency() as f64 * speed;
    let read = |from: isize, to: isize| -> Vec<f32> {
        (from..to).flat_map(|i| [source(i), source(i)]).collect()
    };
    let mut head = lead.round() as isize;
    s.seek(&read(head - s.window() as isize, head), speed);
    let mut out = Vec::new();
    let mut block = [0.0f32; BLOCK * 2];
    while out.len() < frames {
        let end = ((out.len() + BLOCK) as f64 * speed + lead).round() as isize;
        s.process(&read(head, end), &mut block);
        head = end;
        out.extend(block.iter().step_by(2));
    }
    out.truncate(frames);
    out
}

fn sine(hz: f64) -> impl Fn(isize) -> f32 {
    move |i| (0.5 * (std::f64::consts::TAU * hz * i as f64 / RATE as f64).sin()) as f32
}

/// Frequency from the distance between the first and last rising zero crossings.
fn pitch_of(signal: &[f32]) -> f64 {
    let mut crossings = Vec::new();
    for (i, w) in signal.windows(2).enumerate() {
        if w[0] < 0.0 && w[1] >= 0.0 {
            crossings.push(i as f64 + f64::from(-w[0] / (w[1] - w[0])));
        }
    }
    let span = crossings[crossings.len() - 1] - crossings[0];
    (crossings.len() - 1) as f64 * RATE as f64 / span
}

#[test]
fn keeps_the_key_and_level_while_the_tempo_changes() {
    for speed in [0.5, 0.84, 0.92, 1.0, 1.08, 1.5, 2.0] {
        let out = play(&mut stretcher(), sine(440.0), speed, RATE);
        let settled = &out[RATE / 4..];
        let cents = 1200.0 * (pitch_of(settled) / 440.0).log2();
        assert!(cents.abs() < 1.0, "speed {speed}: {cents} cents");
        let peak = settled.iter().fold(0.0f32, |m, s| m.max(s.abs()));
        assert!((0.45..0.55).contains(&peak), "speed {speed}: peak {peak}");
    }
}

#[test]
fn clicks_stay_on_the_beat() {
    // A short burst every half second of source.
    let click = |i: isize| {
        let at = i.rem_euclid(24_000);
        if at < 96 {
            (at as f32 * 0.6).sin() * 0.8
        } else {
            0.0
        }
    };
    for speed in [0.92, 1.0, 1.08, 1.35] {
        let out = play(&mut stretcher(), click, speed, RATE * 3);
        for beat in 1..5 {
            let expected = f64::from(beat) * 24_000.0 / speed;
            let from = (expected - 2400.0) as usize;
            let (mut energy, mut moment) = (0.0f64, 0.0f64);
            for (i, s) in out[from..from + 4800].iter().enumerate() {
                let e = f64::from(s * s);
                energy += e;
                moment += e * (from + i) as f64;
            }
            // The burst is 2 ms long, so its middle is 1 ms after the beat.
            let late_ms = (moment / energy - 48.0 / speed - expected) / RATE as f64 * 1000.0;
            assert!(
                late_ms.abs() < 1.0,
                "speed {speed} beat {beat}: {late_ms} ms"
            );
        }
    }
}

#[test]
fn normal_speed_is_transparent() {
    let mut noise = 7u32;
    let source: Vec<f32> = (0..RATE * 2)
        .map(|_| {
            noise = noise.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (noise >> 8) as f32 / 16_777_216.0 - 0.5
        })
        .collect();
    let read = |i: isize| {
        usize::try_from(i)
            .ok()
            .and_then(|i| source.get(i))
            .copied()
            .unwrap_or(0.0)
    };
    let out = play(&mut stretcher(), read, 1.0, RATE);
    // Once the run-up has passed, what comes out is what went in.
    let run_up = stretcher().output_latency();
    let worst = (run_up..RATE).fold(0.0f32, |m, i| m.max((out[i] - source[i]).abs()));
    assert!(worst < 1e-5, "{worst}");
}

#[test]
fn processing_never_allocates() {
    let mut s = stretcher();
    let input = vec![0.1f32; 2 * 9000];
    let mut out = vec![0.0f32; 2 * 512];
    let before = cpp_allocations();
    assert!(before > 0, "the counter sees C++ allocations");
    s.seek(&input[..2 * 7200], 1.0);
    for i in 0..2000 {
        let frames = [0, 1, 100, 512, 700, 1100][i % 6];
        s.process(&input[..frames * 2], &mut out);
        if i % 500 == 0 {
            s.seek(&input[..2 * 7200], 1.08);
        }
        if i == 1200 {
            s.reset();
        }
    }
    assert_eq!(cpp_allocations(), before);
}
