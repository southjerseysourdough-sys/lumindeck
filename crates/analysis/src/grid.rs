//! Lines a beat grid up with the sound.
//!
//! Most music a DJ plays keeps one tempo from end to end, so its grid is a straight line: found
//! from hundreds of beats at once it is far more exact than any single beat. Music that wanders
//! keeps the beats that were tracked one by one.

use lumindeck_dsp::eq::BandSplit;

/// Steps of the onset curve, and of the search.
const STEP: f64 = 0.001;
/// How far the line may move from the tracked beats, at the middle and at the ends.
const REACH: i32 = 15;
/// Tracked beats of a steady track stay this close to a straight line.
const STEADY: f64 = 0.025;
/// A whole number of BPM is taken when it fits nearly as well: that is what producers type in.
const WHOLE_IS_FINE: f64 = 0.98;
/// How close, in steps, a sudden sound has to be to count for a beat.
const NEAR: usize = 10;
/// Length of a kick's first thump, in steps.
const KICK: usize = 60;
/// Low end this many times stronger half a beat later means the grid is half a beat off. Broken
/// beats have kicks in both places and stay below it.
const CLEARLY: f64 = 2.0;
/// How far the beats stand out from everywhere else, at least, in standard deviations.
const SUPPORT: f64 = 6.0;

/// A straight grid: beat `k` is at `middle + (k - half) * period`.
#[derive(Clone, Copy)]
struct Line {
    middle: f64,
    half: f64,
    period: f64,
}

impl Line {
    fn at(&self, beat: usize) -> f64 {
        self.middle + (beat as f64 - self.half) * self.period
    }
}

/// Returns the tempo and all beats of the track, or `None` if there are too few to tell.
pub fn align(samples: &[f32], rate: u32, bpm: f64, beats: Vec<f64>) -> Option<(f64, Vec<f64>)> {
    if beats.len() < 8 || bpm <= 0.0 {
        return None;
    }
    let numbers = number(&beats, 60.0 / bpm);
    let line = fit(&beats, &numbers)?;
    let mut off: Vec<f64> = beats
        .iter()
        .zip(&numbers)
        .map(|(beat, &k)| (beat - line.at(k)).abs())
        .collect();
    off.sort_by(f64::total_cmp);
    let (onsets, lows) = onsets(samples, rate);
    if off[off.len() * 9 / 10] > STEADY {
        return supported(&onsets, &beats).then_some((60.0 / line.period, beats));
    }

    let count = numbers.last()? + 1;
    let mut line = refine(&onsets, line, count);
    if between_kicks(&lows, &line, count) {
        line.middle += line.period / 2.0;
        line = refine(&onsets, line, count);
    }
    let seconds = samples.len() as f64 / f64::from(rate);
    // The grid covers the whole track, intro and breaks included.
    let first = line.at(0);
    let before = ((first + STEP) / line.period).floor();
    let start = first - before * line.period;
    let count = ((seconds - start) / line.period).ceil().max(0.0) as usize;
    let beats: Vec<f64> = (0..count)
        .map(|k| (start + k as f64 * line.period).max(0.0))
        .collect();
    supported(&onsets, &beats).then_some((60.0 / line.period, beats))
}

/// Whether sudden sounds really fall on the beats. Averaged over the track, every other place
/// between two beats is compared with the beat itself: chance evens out there, a rhythm does not.
fn supported(onsets: &[f64], beats: &[f64]) -> bool {
    let Some(period) = beats
        .first()
        .zip(beats.last())
        .map(|(first, last)| (last - first) / (beats.len() - 1) as f64)
    else {
        return false;
    };
    let places = (period / STEP) as usize;
    let profile: Vec<f64> = (0..places)
        .map(|place| {
            let part = place as f64 / places as f64;
            let sum: f64 = beats
                .windows(2)
                .filter_map(|pair| {
                    onsets.get(((pair[0] + part * (pair[1] - pair[0])) / STEP).round() as usize)
                })
                .sum();
            sum / beats.len() as f64
        })
        .collect();
    let mean = profile.iter().sum::<f64>() / places as f64;
    let spread = (profile.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / places as f64).sqrt();
    let on = profile
        .iter()
        .take(NEAR)
        .chain(profile.iter().rev().take(NEAR))
        .copied()
        .fold(0.0, f64::max);
    on > mean + spread * SUPPORT
}

/// Which beat each one is, counting any the tracker skipped.
fn number(beats: &[f64], period: f64) -> Vec<usize> {
    let mut at = 0;
    let steps = beats.windows(2).map(|pair| {
        at += ((pair[1] - pair[0]) / period).round().max(1.0) as usize;
        at
    });
    std::iter::once(0).chain(steps).collect()
}

/// Least squares.
fn fit(beats: &[f64], numbers: &[usize]) -> Option<Line> {
    let n = beats.len() as f64;
    let half = numbers.iter().map(|&k| k as f64).sum::<f64>() / n;
    let middle = beats.iter().sum::<f64>() / n;
    let (mut over, mut under) = (0.0, 0.0);
    for (beat, &k) in beats.iter().zip(numbers) {
        let x = k as f64 - half;
        over += x * (beat - middle);
        under += x * x;
    }
    let period = over / under;
    (period.is_finite() && period > 0.0).then_some(Line {
        middle,
        half,
        period,
    })
}

/// How suddenly the sound gets louder, every millisecond. Lows, mids and highs are heard on their
/// own, or a loud chord would hide the drums. The second list is the power of the lows.
fn onsets(samples: &[f32], rate: u32) -> (Vec<f64>, Vec<f64>) {
    let step = f64::from(rate) * STEP;
    let steps = (samples.len() as f64 / step) as usize;
    let mut split = BandSplit::new(rate);
    let mut energy = vec![[0.0f64; 3]; steps];
    let mut from = 0;
    for (n, energy) in energy.iter_mut().enumerate() {
        let to = (((n + 1) as f64 * step) as usize).min(samples.len());
        for &x in &samples[from..to] {
            for (sum, [band, _]) in energy.iter_mut().zip(split.run([x.into(); 2])) {
                *sum += band * band;
            }
        }
        split.tidy();
        from = to;
    }
    let mut rise = vec![0.0; steps];
    for band in 0..3 {
        // Rises that stay far below the band's level do not count.
        let mean = energy.iter().map(|e| e[band]).sum::<f64>() / steps.max(1) as f64;
        let floor = mean * 1e-2 + 1e-9;
        let level: Vec<f64> = energy.iter().map(|e| (e[band] + floor).ln()).collect();
        for n in 1..steps {
            // Against the loudest of the last 12 ms, so the swing of a bass note is not a rise.
            let before = level[n.saturating_sub(12)..n]
                .iter()
                .copied()
                .fold(f64::MIN, f64::max);
            rise[n] += (level[n] - before).max(0.0);
        }
    }
    // A little blur lets beats agree that are a millisecond apart.
    let rise = (0..steps)
        .map(|n| {
            let at = |offset: isize| {
                n.checked_add_signed(offset)
                    .and_then(|i| rise.get(i))
                    .copied()
                    .unwrap_or(0.0)
            };
            at(0) + (at(-1) + at(1)) * 0.6 + (at(-2) + at(2)) * 0.2
        })
        .collect();
    (rise, energy.iter().map(|e| e[0]).collect())
}

/// Whether the kick falls between the beats: then hats or a synth were taken for the beat.
fn between_kicks(lows: &[f64], line: &Line, count: usize) -> bool {
    let power = |part: f64| -> f64 {
        (0..count)
            .filter_map(|k| {
                let at = ((line.at(k) + part * line.period) / STEP).round().max(0.0) as usize;
                lows.get(at..at + KICK)
            })
            .flatten()
            .sum()
    };
    power(0.5) > power(0.0) * CLEARLY
}

/// Moves the line to where most of the sudden sounds are.
fn refine(onsets: &[f64], line: Line, count: usize) -> Line {
    let score = |line: &Line| -> f64 {
        (0..count)
            .filter_map(|k| onsets.get((line.at(k) / STEP).round().max(0.0) as usize))
            .sum()
    };
    let best_middle = |period: f64| {
        (-REACH..=REACH)
            .map(|shift| {
                let moved = Line {
                    middle: line.middle + f64::from(shift) * STEP,
                    period,
                    ..line
                };
                (score(&moved), moved)
            })
            .max_by(|a, b| a.0.total_cmp(&b.0))
    };
    let half = (count as f64 / 2.0).max(1.0);
    let best = (-REACH..=REACH)
        .filter_map(|drift| best_middle(line.period + f64::from(drift) * STEP / half))
        .max_by(|a, b| a.0.total_cmp(&b.0));
    let Some((best_score, best)) = best else {
        return line;
    };
    let whole = 60.0 / (60.0 / best.period).round();
    let drift = (whole - line.period).abs() * half;
    match best_middle(whole) {
        Some((score, line))
            if drift <= f64::from(REACH) * STEP && score >= best_score * WHOLE_IS_FINE =>
        {
            line
        }
        _ => best,
    }
}
