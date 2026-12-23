//! Reading the track at scratch speed.
//!
//! A record that runs three times as fast plays everything three times as high. What ends up above
//! the range of the sound card has to be taken out first, or it folds back down as harsh noise that
//! no record makes. The stylus does that with a windowed sinc that gets wider with the speed. Up to
//! about normal speed there is nothing to take out, and the plain interpolation is used.

use crate::looping::{Source, mix};
use crate::track::TrackBuffer;

/// Zero crossings of the sinc on either side.
const CROSSINGS: usize = 8;
/// Table entries between two zero crossings.
const FINE: usize = 128;
/// The filter fades in between these speeds, above what a pitch fader usually does.
const FROM: f64 = 1.1;
const FULL: f64 = 1.35;
/// Widest the filter gets. Nothing moves a record faster for long.
const WIDEST: f64 = 8.0;
/// Where the filter starts to close, as a share of what the sound card can play.
const EDGE: f64 = 0.92;

#[derive(Debug)]
pub struct Stylus {
    /// One side of the windowed sinc.
    table: Box<[f32]>,
}

impl Stylus {
    pub fn new() -> Self {
        let last = CROSSINGS * FINE;
        let table = (0..=last + 1)
            .map(|i| {
                let x = i as f64 / FINE as f64;
                let turn = std::f64::consts::PI * x;
                let sinc = if i == 0 { 1.0 } else { turn.sin() / turn };
                let share = (i as f64 / last as f64).min(1.0) * std::f64::consts::PI;
                let window = 0.42 + 0.5 * share.cos() + 0.08 * (2.0 * share).cos();
                (sinc * window) as f32
            })
            .collect();
        Self { table }
    }

    /// The sound at `position` for a record moving at `speed`.
    #[inline]
    pub fn read(&self, source: &Source, position: f64, speed: f64) -> [f32; 2] {
        let speed = speed.abs();
        if speed <= FROM {
            return source.read(position);
        }
        let filtered = source.read_with(position, |at| {
            self.filtered(source.track, at, source.ready, speed)
        });
        if speed >= FULL {
            return filtered;
        }
        let amount = (speed - FROM) / (FULL - FROM);
        mix(source.read(position), filtered, amount as f32)
    }

    fn filtered(&self, track: &TrackBuffer, position: f64, ready: usize, speed: f64) -> [f32; 2] {
        let squeeze = EDGE / speed.min(WIDEST);
        let half = CROSSINGS as f64 / squeeze;
        let first = (position - half).ceil() as isize;
        let last = (position + half).floor() as isize;
        let (mut left, mut right, mut total) = (0.0_f32, 0.0_f32, 0.0_f32);
        for i in first..=last {
            let at = (i as f64 - position).abs() * squeeze * FINE as f64;
            let slot = at as usize;
            let (Some(&a), Some(&b)) = (self.table.get(slot), self.table.get(slot + 1)) else {
                continue;
            };
            let weight = a + (b - a) * (at - slot as f64) as f32;
            let [l, r] = track.frame(i, ready);
            left += l * weight;
            right += r * weight;
            total += weight;
        }
        if total.abs() < 1e-6 {
            return [0.0; 2];
        }
        [left / total, right / total]
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::track::TrackWriter;
    use std::sync::Arc;

    /// Loudness of a tone of `hertz` on a record running at `speed`.
    fn level(hertz: f64, speed: f64) -> (f64, f64) {
        let frames = 48_000;
        let track = Arc::new(TrackBuffer::new(48_000, frames));
        let mut w = TrackWriter::new(Arc::clone(&track));
        let audio: Vec<f32> = (0..frames)
            .flat_map(|i| {
                let turn = std::f64::consts::TAU * hertz * i as f64 / 48_000.0;
                [turn.sin() as f32; 2]
            })
            .collect();
        assert!(w.push_interleaved(&audio));
        w.finish();
        let source = Source {
            track: &track,
            ready: track.frames_ready(),
            complete: true,
            looped: None,
        };
        let stylus = Stylus::new();
        let count = 4_000;
        let rms = |read: &dyn Fn(f64) -> [f32; 2]| {
            let sum: f64 = (0..count)
                .map(|i| f64::from(read(2_000.0 + f64::from(i) * speed)[0]).powi(2))
                .sum();
            (sum / f64::from(count)).sqrt() * std::f64::consts::SQRT_2
        };
        (
            rms(&|at| stylus.read(&source, at, speed)),
            rms(&|at| source.read(at)),
        )
    }

    #[test]
    fn what_a_fast_record_cannot_play_is_silent_and_not_noise() {
        // 12 kHz at three times the speed is 36 kHz.
        let (filtered, plain) = level(12_000.0, 3.0);
        assert!(plain > 0.5, "folds back without the filter: {plain}");
        assert!(filtered < 0.001, "{filtered}");
    }

    #[test]
    fn what_it_can_play_stays_as_loud_as_it_was() {
        for (hertz, speed) in [(200.0, 3.0), (4_000.0, 3.0), (1_000.0, 7.0), (8_000.0, 1.2)] {
            let (filtered, _) = level(hertz, speed);
            assert!(
                (filtered - 1.0).abs() < 0.03,
                "{hertz} Hz at {speed}: {filtered}"
            );
        }
    }
}
