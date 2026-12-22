//! One-knob DJ filter: turn left to close a low pass, right to open a high pass, centre is off.
//!
//! Each side is two state variable filters in series (24 dB per octave with a gentle resonant
//! edge). The topology-preserving form stays stable and smooth while the cutoff is swept, which a
//! plain biquad does not promise. Written from Zavalishin's and Simper's published equations.

use crate::{Frame, tidy};

/// Low pass cutoff just left of centre and fully left.
pub const LOW_PASS_HZ: (f64, f64) = (20_000.0, 60.0);
/// High pass cutoff just right of centre and fully right.
pub const HIGH_PASS_HZ: (f64, f64) = (20.0, 10_000.0);
/// Q of the two stages. Butterworth would be 0.54 and 1.31; the second is raised for some edge.
const STAGE_Q: [f64; 2] = [0.54, 1.7];
/// The filtered signal fades in over this much travel, so the centre is truly off.
const FADE_TRAVEL: f64 = 0.04;
/// The cutoff is recalculated this often while the knob moves.
const CONTROL_FRAMES: u32 = 16;
const SMOOTH_SECONDS: f64 = 0.008;

/// Cutoff for a knob travel from 0 (centre) to 1 (end stop): equal travel is equal octaves.
fn cutoff((start, end): (f64, f64), travel: f64) -> f64 {
    start * (end / start).powf(travel.clamp(0.0, 1.0))
}

#[derive(Debug, Clone, Copy)]
struct Stage {
    k: f64,
    a1: f64,
    a2: f64,
    a3: f64,
    s1: Frame,
    s2: Frame,
}

impl Stage {
    fn new(q: f64) -> Self {
        Self {
            k: 1.0 / q,
            a1: 1.0,
            a2: 0.0,
            a3: 0.0,
            s1: [0.0; 2],
            s2: [0.0; 2],
        }
    }

    fn tune(&mut self, g: f64) {
        self.a1 = 1.0 / (1.0 + g * (g + self.k));
        self.a2 = g * self.a1;
        self.a3 = g * self.a2;
    }

    /// Returns the low pass and high pass outputs.
    #[inline]
    fn run(&mut self, x: Frame) -> (Frame, Frame) {
        let mut low = [0.0; 2];
        let mut high = [0.0; 2];
        for i in 0..2 {
            let v3 = x[i] - self.s2[i];
            let v1 = self.a1 * self.s1[i] + self.a2 * v3;
            let v2 = self.s2[i] + self.a2 * self.s1[i] + self.a3 * v3;
            self.s1[i] = 2.0 * v1 - self.s1[i];
            self.s2[i] = 2.0 * v2 - self.s2[i];
            low[i] = v2;
            high[i] = x[i] - self.k * v1 - v2;
        }
        (low, high)
    }
}

#[derive(Debug)]
pub struct SweepFilter {
    sample_rate: f64,
    target: f64,
    position: f64,
    smoothing: f64,
    until_tune: u32,
    /// Both sides always run, so crossing the centre never starts a cold filter.
    low_pass: [Stage; 2],
    high_pass: [Stage; 2],
}

impl SweepFilter {
    pub fn new(sample_rate: u32) -> Self {
        let sample_rate = f64::from(sample_rate.max(1));
        let mut filter = Self {
            sample_rate,
            target: 0.0,
            position: 0.0,
            smoothing: 1.0 - (-1.0 / (sample_rate * SMOOTH_SECONDS)).exp(),
            until_tune: 0,
            low_pass: STAGE_Q.map(Stage::new),
            high_pass: STAGE_Q.map(Stage::new),
        };
        filter.tune();
        filter
    }

    /// Knob position from -1 (low pass closed) through 0 (off) to 1 (high pass fully up).
    pub fn set(&mut self, position: f32) {
        self.target = f64::from(position).clamp(-1.0, 1.0);
    }

    /// Finishes the knob move at once. For use while the channel is silent.
    pub fn settle(&mut self) {
        if self.position != self.target {
            self.position = self.target;
            self.tune();
        }
    }

    fn tune(&mut self) {
        let g = |hz: f64| {
            (std::f64::consts::PI * hz.min(self.sample_rate * 0.46) / self.sample_rate).tan()
        };
        let low = g(cutoff(LOW_PASS_HZ, -self.position));
        let high = g(cutoff(HIGH_PASS_HZ, self.position));
        self.low_pass.iter_mut().for_each(|s| s.tune(low));
        self.high_pass.iter_mut().for_each(|s| s.tune(high));
    }

    #[inline]
    pub fn run(&mut self, x: Frame) -> Frame {
        if self.position != self.target {
            self.position += (self.target - self.position) * self.smoothing;
            if (self.target - self.position).abs() < 1e-5 {
                self.position = self.target;
                self.until_tune = 0;
            }
            if self.until_tune == 0 {
                self.tune();
                self.until_tune = CONTROL_FRAMES;
            }
            self.until_tune -= 1;
        }
        let low = self.low_pass.iter_mut().fold(x, |x, s| s.run(x).0);
        let high = self.high_pass.iter_mut().fold(x, |x, s| s.run(x).1);
        let filtered = if self.position < 0.0 { low } else { high };
        let wet = (self.position.abs() / FADE_TRAVEL).min(1.0);
        std::array::from_fn(|i| x[i] + (filtered[i] - x[i]) * wet)
    }

    /// Call once per block.
    pub fn tidy(&mut self) {
        for stage in self.low_pass.iter_mut().chain(&mut self.high_pass) {
            tidy(&mut stage.s1);
            tidy(&mut stage.s2);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::{RATES, response_db};

    fn measure(rate: u32, position: f32, hz: f64) -> f64 {
        let mut filter = SweepFilter::new(rate);
        filter.set(position);
        filter.settle();
        response_db(rate, hz, |x| filter.run(x))
    }

    #[test]
    fn centre_is_exactly_off() {
        let mut filter = SweepFilter::new(48_000);
        for i in 0..1000 {
            let x = [f64::from(i % 37) * 0.02, f64::from(i % 11) * -0.05];
            assert_eq!(filter.run(x), x);
        }
    }

    #[test]
    fn left_is_a_low_pass_and_right_a_high_pass() {
        for rate in RATES {
            // Half left puts the cutoff near 1.1 kHz, half right near 450 Hz.
            assert!(measure(rate, -0.5, 80.0).abs() < 0.3);
            assert!(measure(rate, -0.5, 8000.0) < -60.0);
            assert!(measure(rate, 0.5, 6000.0).abs() < 0.3);
            assert!(measure(rate, 0.5, 60.0) < -60.0);
            // End stops still pass the far end of the spectrum.
            assert!(measure(rate, -1.0, 1000.0) < -80.0);
            assert!(measure(rate, 1.0, 100.0) < -80.0);
        }
    }

    #[test]
    fn resonance_stays_mild() {
        for step in 0..60 {
            let hz = 200.0 * 1.06_f64.powi(step);
            assert!(measure(48_000, -0.5, hz) < 4.0, "{hz} Hz");
            assert!(measure(48_000, 0.5, hz) < 4.0, "{hz} Hz");
        }
    }

    #[test]
    fn fast_sweeps_stay_bounded_and_never_click() {
        let mut filter = SweepFilter::new(48_000);
        let mut last = 0.0;
        for i in 0..96_000_i32 {
            if i % 1500 == 0 {
                filter.set(if (i / 1500) % 2 == 0 { 1.0 } else { -1.0 });
            }
            let x = (f64::from(i) * 100.0 * std::f64::consts::TAU / 48_000.0).sin() * 0.5;
            let [y, _] = filter.run([x, x]);
            assert!(y.abs() < 1.0, "{y} at {i}");
            assert!((y - last).abs() < 0.05, "step {} at {i}", y - last);
            last = y;
        }
    }
}
