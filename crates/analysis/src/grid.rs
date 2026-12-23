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
/// How far the beats stand out from an ordinary place between them, at least. Songs with a beat
/// reach 10 to 130, speech of this length stays below 8.
const SUPPORT: f64 = 10.0;
/// Fewer beats than this line up by chance more easily, so they have to stand out further.
const FEW: usize = 32;
const SUPPORT_OF_FEW: f64 = 30.0;
/// Tracked beats that stand out this many times more than the straight line show that the tempo
/// does wander, if only a little.
const BENT: f64 = 1.5;
/// How much stronger the beats are, at least, once a miscount is put right.
const STRONGER: f64 = 1.1;
/// The fastest tempo that a miscount is corrected to.
const FASTEST: f64 = 200.0;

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
    let (onsets, lows) = onsets(samples, rate);
    let (bpm, beats) = recount(&onsets, bpm, beats);
    let numbers = number(&beats, 60.0 / bpm);
    let line = fit(&beats, &numbers)?;
    let mut off: Vec<f64> = beats
        .iter()
        .zip(&numbers)
        .map(|(beat, &k)| (beat - line.at(k)).abs())
        .collect();
    off.sort_by(f64::total_cmp);
    let tracked = support(&onsets, &beats);
    let as_tracked = (60.0 / line.period, on_kicks(&lows, &beats));
    if off[off.len() * 9 / 10] > STEADY {
        return enough(tracked, &beats).then_some(as_tracked);
    }

    let count = numbers.last()? + 1;
    let mut line = refine(&onsets, line, count);
    let on_line: Vec<f64> = (0..count).map(|k| line.at(k)).collect();
    if between_kicks(&lows, &on_line) {
        line.middle += line.period / 2.0;
        line = refine(&onsets, line, count);
    }
    let seconds = samples.len() as f64 / f64::from(rate);
    // The grid covers the whole track, intro and breaks included.
    let first = line.at(0);
    let before = ((first + STEP) / line.period).floor();
    let start = first - before * line.period;
    let count = ((seconds - start) / line.period).ceil().max(0.0) as usize;
    let straight: Vec<f64> = (0..count)
        .map(|k| (start + k as f64 * line.period).max(0.0))
        .collect();
    let on_line = support(&onsets, &straight);
    if tracked > on_line * BENT {
        return enough(tracked, &beats).then_some(as_tracked);
    }
    enough(on_line, &straight).then_some((60.0 / line.period, straight))
}

fn enough(support: f64, beats: &[f64]) -> bool {
    support
        > if beats.len() < FEW {
            SUPPORT_OF_FEW
        } else {
            SUPPORT
        }
}

/// The tracker sometimes counts two beats where the music has three. Every other one is then on a
/// beat, and the three are stronger than the two were.
fn recount(onsets: &[f64], bpm: f64, beats: Vec<f64>) -> (f64, Vec<f64>) {
    if bpm * 1.5 > FASTEST {
        return (bpm, beats);
    }
    // Which of the first two beats is the one to keep is not known.
    (0..2)
        .map(|first| {
            let three: Vec<f64> = beats[first..]
                .windows(3)
                .step_by(2)
                .flat_map(|two| {
                    let third = (two[2] - two[0]) / 3.0;
                    [two[0], two[0] + third, two[0] + 2.0 * third]
                })
                .collect();
            (strength(onsets, &three), three)
        })
        .max_by(|a, b| a.0.total_cmp(&b.0))
        .filter(|(found, _)| *found > strength(onsets, &beats) * STRONGER)
        .map_or((bpm, beats), |(_, three)| (bpm * 1.5, three))
}

/// How suddenly the sound gets louder at the beats, on average.
fn strength(onsets: &[f64], beats: &[f64]) -> f64 {
    let near = NEAR as isize;
    (-near..=near)
        .map(|off| {
            let heard = beats.iter().filter_map(|beat| {
                onsets.get(((beat / STEP).round() as usize).checked_add_signed(off)?)
            });
            heard.sum::<f64>() / beats.len().max(1) as f64
        })
        .fold(0.0, f64::max)
}

/// How clearly sudden sounds fall on the beats. Averaged over the track, the beat is compared with
/// an ordinary place between two beats, and with how much such places differ. Medians, because hats
/// and claps between the beats are part of the rhythm and must not count against it.
fn support(onsets: &[f64], beats: &[f64]) -> f64 {
    let Some(period) = beats
        .first()
        .zip(beats.last())
        .map(|(first, last)| (last - first) / (beats.len() - 1) as f64)
    else {
        return 0.0;
    };
    let places = (period / STEP) as usize;
    if places == 0 {
        return 0.0;
    }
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
    let usual = median(profile.clone());
    let spread = median(profile.iter().map(|x| (x - usual).abs()).collect());
    let on = profile
        .iter()
        .take(NEAR)
        .chain(profile.iter().rev().take(NEAR))
        .copied()
        .fold(0.0, f64::max);
    // Between the clicks of a metronome there is nothing at all.
    (on - usual) / (spread * 1.4826).max(1e-9)
}

fn median(mut values: Vec<f64>) -> f64 {
    let middle = values.len() / 2;
    *values.select_nth_unstable_by(middle, f64::total_cmp).1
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
fn between_kicks(lows: &[f64], beats: &[f64]) -> bool {
    let power = |part: f64| -> f64 {
        beats
            .windows(2)
            .filter_map(|pair| {
                let at = pair[0] + part * (pair[1] - pair[0]);
                let at = (at / STEP).round().max(0.0) as usize;
                lows.get(at..at + KICK)
            })
            .flatten()
            .sum()
    };
    power(0.5) > power(0.0) * CLEARLY
}

/// The tracked beats, moved by half a beat if that is where the kick is.
fn on_kicks(lows: &[f64], beats: &[f64]) -> Vec<f64> {
    if !between_kicks(lows, beats) {
        return beats.to_vec();
    }
    beats
        .windows(2)
        .map(|pair| f64::midpoint(pair[0], pair[1]))
        .collect()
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

#[cfg(test)]
mod tests {
    use lumindeck_fixtures::{Style, groove};

    use super::*;

    /// Beats that were tracked at two thirds of the tempo are put right, correct ones left alone.
    #[test]
    fn two_beats_counted_where_there_are_three() {
        for (style, bpm) in [(Style::House, 126.0), (Style::HipHop, 88.0)] {
            let sound = groove(style, bpm, 0.3, 60.0, 44_100);
            for (counted, first) in [(bpm, 0.0), (bpm / 1.5, 0.0), (bpm / 1.5, 0.5)] {
                let beats = (0..(55.0 * counted / 60.0) as usize)
                    .map(|k| 0.3 + first * 60.0 / bpm + k as f64 * 60.0 / counted)
                    .collect();
                let (found, _) = align(&sound, 44_100, counted, beats).unwrap_or_default();
                assert!(
                    (found - bpm).abs() < 0.02,
                    "{bpm} counted as {counted} from {first}: {found}"
                );
            }
        }
    }
}
