//! Three band DJ equaliser.
//!
//! The signal is split into low, mid and high with fourth-order Linkwitz-Riley crossovers, each
//! band gets its own gain, and the bands are added back. Because the bands really are separate, a
//! killed band is gone rather than turned down, and with every gain at one the sum is flat.

use biquad::Type;

use crate::section::Section;
use crate::{Frame, Ramp};

/// Crossover between low and mid.
pub const LOW_MID_HZ: f64 = 250.0;
/// Crossover between mid and high.
pub const MID_HIGH_HZ: f64 = 2500.0;
/// About 5 ms at 48 kHz: fast enough to punch a kill on the beat, slow enough not to click.
const RAMP_FRAMES: u32 = 256;

/// Splits audio into low, mid and high. The three add up to a flat response.
#[derive(Debug)]
pub struct BandSplit {
    /// Low pass twice, then the phase shift the upper crossover gives the other two bands.
    low: [Section; 3],
    above_low: [Section; 2],
    mid: [Section; 2],
    high: [Section; 2],
}

/// The channel EQ: a [`BandSplit`] with a gain on each band.
#[derive(Debug)]
pub struct ThreeBand {
    split: BandSplit,
    gains: [Ramp; 3],
}

#[inline]
fn chain(sections: &mut [Section], x: Frame) -> Frame {
    sections.iter_mut().fold(x, |x, section| section.run(x))
}

impl BandSplit {
    pub fn new(sample_rate: u32) -> Self {
        let section = |kind, hz| Section::new(kind, sample_rate, hz);
        let pair = |kind, hz| [section(kind, hz), section(kind, hz)];
        Self {
            low: [
                section(Type::LowPass, LOW_MID_HZ),
                section(Type::LowPass, LOW_MID_HZ),
                section(Type::AllPass, MID_HIGH_HZ),
            ],
            above_low: pair(Type::HighPass, LOW_MID_HZ),
            mid: pair(Type::LowPass, MID_HIGH_HZ),
            high: pair(Type::HighPass, MID_HIGH_HZ),
        }
    }

    /// One frame of low, mid and high.
    #[inline]
    pub fn run(&mut self, x: Frame) -> [Frame; 3] {
        let low = chain(&mut self.low, x);
        let rest = chain(&mut self.above_low, x);
        let mid = chain(&mut self.mid, rest);
        let high = chain(&mut self.high, rest);
        [low, mid, high]
    }

    /// Call once per block.
    pub fn tidy(&mut self) {
        self.low
            .iter_mut()
            .chain(&mut self.above_low)
            .chain(&mut self.mid)
            .chain(&mut self.high)
            .for_each(Section::tidy);
    }
}

impl ThreeBand {
    pub fn new(sample_rate: u32) -> Self {
        Self {
            split: BandSplit::new(sample_rate),
            gains: std::array::from_fn(|_| Ramp::new(1.0, RAMP_FRAMES)),
        }
    }

    /// Linear gain of one band: 0 is low, 1 mid, 2 high.
    pub fn set_gain(&mut self, band: usize, gain: f32) {
        if let Some(ramp) = self.gains.get_mut(band) {
            ramp.set(gain);
        }
    }

    /// Finishes gain moves at once. For use while the channel is silent.
    pub fn settle(&mut self) {
        for gain in &mut self.gains {
            gain.settle();
        }
    }

    #[inline]
    pub fn run(&mut self, x: Frame) -> Frame {
        let [low, mid, high] = self.split.run(x);
        let [low_gain, mid_gain, high_gain] =
            std::array::from_fn(|band| f64::from(self.gains[band].next_value()));
        std::array::from_fn(|i| low[i] * low_gain + mid[i] * mid_gain + high[i] * high_gain)
    }

    /// Call once per block.
    pub fn tidy(&mut self) {
        self.split.tidy();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::{RATES, response_db};

    fn eq(rate: u32, gains: [f32; 3]) -> ThreeBand {
        let mut eq = ThreeBand::new(rate);
        for (band, gain) in gains.into_iter().enumerate() {
            eq.set_gain(band, gain);
        }
        eq.settle();
        eq
    }

    fn measure(rate: u32, gains: [f32; 3], hz: f64) -> f64 {
        let mut eq = eq(rate, gains);
        response_db(rate, hz, |x| eq.run(x))
    }

    #[test]
    fn neutral_is_flat() {
        for rate in RATES {
            for hz in [30.0, 100.0, 250.0, 700.0, 2500.0, 6000.0, 15_000.0] {
                let db = measure(rate, [1.0; 3], hz);
                assert!(db.abs() < 0.01, "{hz} Hz at {rate}: {db} dB");
            }
        }
    }

    #[test]
    fn a_killed_band_is_gone_and_the_others_stay() {
        for rate in RATES {
            let low = [0.0, 1.0, 1.0];
            assert!(measure(rate, low, 60.0) < -45.0);
            assert!(measure(rate, low, 1000.0).abs() < 0.2);
            let mid = [1.0, 0.0, 1.0];
            assert!(measure(rate, mid, 790.0) < -30.0);
            assert!(measure(rate, mid, 50.0).abs() < 0.2);
            assert!(measure(rate, mid, 12_000.0).abs() < 0.2);
            let high = [1.0, 1.0, 0.0];
            assert!(measure(rate, high, 10_000.0) < -45.0);
            assert!(measure(rate, high, 600.0).abs() < 0.2);
        }
    }

    #[test]
    fn a_boost_lifts_only_its_band() {
        let boost = [1.995_262_3, 1.0, 1.0]; // +6 dB
        assert!((measure(48_000, boost, 50.0) - 6.0).abs() < 0.1);
        assert!(measure(48_000, boost, 5000.0).abs() < 0.05);
    }

    #[test]
    fn a_kill_does_not_click() {
        let mut eq = eq(48_000, [1.0; 3]);
        let mut last = 0.0;
        for i in 0..9600 {
            if i == 4800 {
                eq.set_gain(0, 0.0);
            }
            let x = (f64::from(i) * 60.0 * std::f64::consts::TAU / 48_000.0).sin();
            let [y, _] = eq.run([x, x]);
            // The steepest step of the 60 Hz tone itself is 0.0079.
            assert!((y - last).abs() < 0.013, "step at {i}: {}", y - last);
            last = y;
        }
        assert!(last.abs() < 0.01);
    }

    #[test]
    fn recovers_from_a_bad_sample() {
        let mut eq = eq(48_000, [1.0; 3]);
        eq.run([f64::NAN, f64::INFINITY]);
        eq.tidy();
        let y = (0..48_000).fold([0.0; 2], |_, _| eq.run([0.5, 0.5]));
        assert!((y[0] - 0.5).abs() < 1e-6 && (y[1] - 0.5).abs() < 1e-6);
    }
}
