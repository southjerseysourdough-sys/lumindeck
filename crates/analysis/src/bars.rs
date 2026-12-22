//! Finds beat one of the bar, taking every bar to have four beats.
//!
//! Three things mark it, summed over the whole track: chords and bass notes change there, the kick
//! falls there, and it may simply be louder.

use rustfft::FftPlanner;
use rustfft::num_complex::Complex;

const FFT: usize = 8192;
/// Seconds the listening window opens before a beat.
const RISE: f64 = 0.005;
/// One band per semitone from about 65 Hz to 2 kHz.
const SEMITONES: usize = 60;
const LOWEST_NOTE: f64 = 36.0;
/// Weights of a change of notes, of low end, and of loudness, which only settles ties.
const WEIGHTS: [f64; 3] = [1.0, 1.0, 0.3];
/// Low end below this part of the sound is no kick or bass, and hardly counts.
const AUDIBLE_LOW: f64 = 0.3;
/// A beat this far below the average is silence.
const SILENT: f64 = 0.05;

struct Beat {
    notes: [f64; SEMITONES],
    low: f64,
    /// The whole spectrum, on the scale of `low`.
    all: f64,
    loud: f64,
}

/// Index (0 to 3) of the first beat that starts a bar.
pub fn first_bar(samples: &[f32], rate: u32, beats: &[f64]) -> usize {
    let listened = listen(samples, rate, beats);
    let mut marks = [[0.0f64; 3]; 4];
    let mut counts = [0.0f64; 4];
    let all = listened.iter().map(|beat| beat.all).sum::<f64>() / listened.len().max(1) as f64;
    for k in 2..listened.len().saturating_sub(1) {
        // Going into or out of silence says nothing about bars.
        if listened[k - 2..k + 2].iter().any(|b| b.all < all * SILENT) {
            continue;
        }
        let mark = &mut marks[k % 4];
        // Pairs of beats, so that a snare on every other one looks the same on both sides.
        mark[0] += change(&listened[k - 2..k], &listened[k..k + 2]);
        mark[1] += listened[k].low;
        mark[2] += listened[k].loud;
        counts[k % 4] += 1.0;
    }
    for (mark, count) in marks.iter_mut().zip(counts) {
        for value in mark {
            *value /= count.max(1.0);
        }
    }
    let mut totals: [f64; 3] =
        std::array::from_fn(|i| marks.iter().map(|m| m[i]).sum::<f64>().max(1e-12));
    totals[1] = totals[1].max(4.0 * AUDIBLE_LOW * all);
    let score = |phase: usize| -> f64 {
        (0..3)
            .map(|i| WEIGHTS[i] * marks[phase][i] / totals[i])
            .sum()
    };
    // Backwards, so that the earliest wins a tie.
    (0..4)
        .rev()
        .max_by(|&a, &b| score(a).total_cmp(&score(b)))
        .unwrap_or(0)
}

fn listen(samples: &[f32], rate: u32, beats: &[f64]) -> Vec<Beat> {
    let rate = f64::from(rate);
    let fft = FftPlanner::<f32>::new().plan_fft_forward(FFT);
    let mut scratch = vec![Complex::default(); fft.get_inplace_scratch_len()];
    let mut spectrum = vec![Complex::default(); FFT];
    // Rises just before the beat and then fades, so the beat itself counts most.
    let rise = (rate * RISE) as usize;
    let half = |part: f32| 0.5 - 0.5 * (std::f32::consts::PI * part).cos();
    let window: Vec<f32> = (0..FFT)
        .map(|i| {
            if i < rise {
                half(i as f32 / rise as f32)
            } else {
                half((FFT - i) as f32 / (FFT - rise) as f32)
            }
        })
        .collect();
    let bin_of = |note: f64| {
        let hz = 440.0 * 2f64.powf((note - 69.0) / 12.0);
        (hz * FFT as f64 / rate).round() as usize
    };
    beats
        .iter()
        .map(|beat| {
            let from = (((beat - RISE).max(0.0) * rate) as usize).min(samples.len());
            let heard = &samples[from..(from + FFT).min(samples.len())];
            for (i, slot) in spectrum.iter_mut().enumerate() {
                *slot = Complex::new(heard.get(i).copied().unwrap_or(0.0) * window[i], 0.0);
            }
            fft.process_with_scratch(&mut spectrum, &mut scratch);
            let sum = |from: usize, to: usize| -> f64 {
                spectrum[from..to.max(from + 1)]
                    .iter()
                    .map(|c| f64::from(c.norm()))
                    .sum()
            };
            let strength = |to: usize| -> f64 {
                let power: f32 = spectrum[1..to].iter().map(Complex::norm_sqr).sum();
                f64::from(power).sqrt()
            };
            let notes = std::array::from_fn(|i| {
                let note = LOWEST_NOTE + i as f64;
                sum(bin_of(note - 0.5), bin_of(note + 0.5)).sqrt()
            });
            let first = &heard[..heard.len().min((rate * 0.05) as usize)];
            Beat {
                notes,
                low: strength(bin_of(LOWEST_NOTE + 14.0)),
                all: strength(FFT / 2),
                loud: first
                    .iter()
                    .fold(0.0f32, |peak, x| peak.max(x.abs()))
                    .into(),
            }
        })
        .collect()
}

/// 0 when the same notes sound before and after, up to 1 when none do.
fn change(before: &[Beat], after: &[Beat]) -> f64 {
    let blend = |beats: &[Beat]| -> [f64; SEMITONES] {
        std::array::from_fn(|i| beats.iter().map(|beat| beat.notes[i]).sum())
    };
    let (a, b) = (blend(before), blend(after));
    let dot = |x: &[f64], y: &[f64]| x.iter().zip(y).map(|(x, y)| x * y).sum::<f64>();
    let size = (dot(&a, &a) * dot(&b, &b)).sqrt();
    if size > 0.0 {
        (1.0 - dot(&a, &b) / size).max(0.0)
    } else {
        0.0
    }
}
