//! Look-ahead peak limiter for the master output.
//!
//! The audio is delayed by the look-ahead so the gain is already down when a peak arrives. Below
//! the ceiling the signal is untouched apart from the delay. The gain is a sliding minimum of what
//! each frame needs, released slowly, then averaged over the look-ahead: every average that
//! reaches a frame only covers gains that already allow for it, so the ceiling holds exactly.

const LOOKAHEAD_SECONDS: f64 = 0.0015;
const RELEASE_SECONDS: f64 = 0.08;

#[derive(Debug)]
pub struct Limiter {
    ceiling: f32,
    release: f64,
    /// Ring index shared by the delay line and the averaging window.
    at: usize,
    delay: Box<[[f32; 2]]>,
    window: Box<[f64]>,
    window_sum: f64,
    gain: f64,
    /// Frames that could still be the window's minimum, as (frame number, gain), smallest first.
    minimums: Box<[(u64, f32)]>,
    head: usize,
    len: usize,
    frame: u64,
}

impl Limiter {
    /// `ceiling` is the highest linear output level.
    pub fn new(sample_rate: u32, ceiling: f32) -> Self {
        let rate = f64::from(sample_rate.max(1));
        let frames = ((rate * LOOKAHEAD_SECONDS).ceil() as usize).max(1);
        Self {
            ceiling,
            release: 1.0 - (-1.0 / (rate * RELEASE_SECONDS)).exp(),
            at: 0,
            delay: vec![[0.0; 2]; frames].into_boxed_slice(),
            window: vec![1.0; frames].into_boxed_slice(),
            window_sum: frames as f64,
            gain: 1.0,
            minimums: vec![(0, 1.0); frames].into_boxed_slice(),
            head: 0,
            len: 0,
            frame: 0,
        }
    }

    /// How many frames late the output is.
    pub fn latency_frames(&self) -> usize {
        self.delay.len() - 1
    }

    /// Lowest gain needed by any frame in the look-ahead window, after adding this one.
    #[inline]
    fn sliding_minimum(&mut self, needed: f32) -> f32 {
        let size = self.minimums.len();
        if self.len > 0 && self.minimums[self.head].0 + size as u64 <= self.frame {
            self.head = (self.head + 1) % size;
            self.len -= 1;
        }
        while self.len > 0 && self.minimums[(self.head + self.len - 1) % size].1 >= needed {
            self.len -= 1;
        }
        self.minimums[(self.head + self.len) % size] = (self.frame, needed);
        self.len += 1;
        self.frame += 1;
        self.minimums[self.head].1
    }

    /// Takes one frame in and returns the delayed, limited frame and the gain applied to it.
    #[inline]
    pub fn run(&mut self, input: [f32; 2]) -> ([f32; 2], f32) {
        // One broken sample must not silence the output or reach the speakers.
        let input = input.map(|s| if s.is_finite() { s } else { 0.0 });
        let peak = input[0].abs().max(input[1].abs());
        let needed = if peak > self.ceiling {
            self.ceiling / peak
        } else {
            1.0
        };
        let allowed = f64::from(self.sliding_minimum(needed));
        self.gain = if allowed < self.gain {
            allowed
        } else {
            self.gain + (allowed - self.gain) * self.release
        };

        self.window_sum += self.gain - self.window[self.at];
        self.window[self.at] = self.gain;
        self.delay[self.at] = input;
        self.at = (self.at + 1) % self.delay.len();
        let gain = (self.window_sum / self.window.len() as f64) as f32;
        let ceiling = self.ceiling;
        // The clamp only catches rounding in the last bit.
        let output = self.delay[self.at].map(|s| (s * gain).clamp(-ceiling, ceiling));
        (output, gain)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::RATES;

    const CEILING: f32 = 0.944;

    #[test]
    fn quiet_audio_passes_unchanged_after_the_delay() {
        let mut limiter = Limiter::new(48_000, CEILING);
        let delay = limiter.latency_frames();
        assert_eq!(delay, 71);
        let input = |i: usize| [(i as f32 * 0.05).sin() * 0.9, (i as f32 * 0.03).cos() * 0.9];
        for i in 0..5000 {
            let (out, gain) = limiter.run(input(i));
            assert_eq!(gain, 1.0);
            if i >= delay {
                assert_eq!(out, input(i - delay));
            }
        }
    }

    #[test]
    fn the_ceiling_holds_without_clipping_the_waveform() {
        for rate in RATES {
            let mut limiter = Limiter::new(rate, CEILING);
            let delay = limiter.latency_frames();
            let mut noise = 1_u32;
            let mut history = Vec::new();
            for i in 0..rate as usize {
                // Loud noise in bursts, the worst case for a limiter.
                noise = noise.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let loud = if (i / 700) % 3 == 0 { 8.0 } else { 0.4 };
                let sample = (noise as f32 / u32::MAX as f32 * 2.0 - 1.0) * loud;
                history.push(sample);
                let ([left, right], gain) = limiter.run([sample, -sample * 0.5]);
                assert!(left.abs() <= CEILING, "{left} at {i}");
                if i >= delay {
                    // Gain alone keeps the peak down: the safety clamp did nothing audible.
                    let expected = history[i - delay] * gain;
                    assert!((left - expected).abs() < 1e-4);
                    assert!(
                        (right + expected * 0.5).abs() < 1e-4,
                        "stereo stays balanced"
                    );
                }
            }
        }
    }

    #[test]
    fn the_gain_recovers_after_a_peak() {
        let mut limiter = Limiter::new(48_000, CEILING);
        limiter.run([4.0, 0.0]);
        let lowest = (0..200).fold(1.0_f32, |low, _| low.min(limiter.run([0.1; 2]).1));
        assert!((lowest - CEILING / 4.0).abs() < 0.01, "{lowest}");
        let gain = (0..48_000).fold(0.0, |_, _| limiter.run([0.1; 2]).1);
        assert!(gain > 0.999);
    }

    #[test]
    fn broken_samples_become_silence() {
        let mut limiter = Limiter::new(48_000, CEILING);
        for _ in 0..200 {
            let (out, _) = limiter.run([f32::NAN, f32::INFINITY]);
            assert_eq!(out, [0.0; 2]);
        }
    }
}
