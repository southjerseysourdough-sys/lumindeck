//! Prints what stretching costs per audio block: `cargo run --release -p lumindeck-stretch
//! --example cost`.
#![allow(clippy::print_stdout)]

use std::time::Instant;

use lumindeck_stretch::Stretch;

fn main() {
    for rate in [48_000usize, 96_000] {
        for (name, block_ms, interval_ms) in [
            ("default", 120, 30),
            ("cheaper", 100, 40),
            ("short", 80, 20),
        ] {
            let mut s = Stretch::new(rate * block_ms / 1000, rate * interval_ms / 1000);
            let out_frames = rate * 3 / 1000;
            let mut noise = 1u32;
            let mut out = vec![0.0; out_frames * 2];
            let mut times = Vec::new();
            for i in 0..4000 {
                let frames = out_frames * 108 / 100 + i % 2;
                let input: Vec<f32> = (0..frames * 2)
                    .map(|_| {
                        noise = noise.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                        (noise >> 8) as f32 / 16_777_216.0 - 0.5
                    })
                    .collect();
                let t = Instant::now();
                s.process(&input, &mut out);
                times.push(t.elapsed().as_secs_f64() * 1e6);
            }
            times.sort_by(f64::total_cmp);
            let mean = times.iter().sum::<f64>() / times.len() as f64;
            println!(
                "{rate} Hz {name:8} in {:5} out {:5} frames | 3 ms block: mean {mean:6.1} us, p99 {:6.1}, max {:6.1}",
                s.input_latency(),
                s.output_latency(),
                times[times.len() * 99 / 100],
                times[times.len() - 1],
            );
        }
    }
}
