//! A small picture of a track: for every 5 ms, how loud its lows, mids and highs get.

use lumindeck_dsp::eq::BandSplit;

pub const BINS_PER_SECOND: u32 = 200;

/// Peak level of the lows, mids and highs, 255 being full scale. The bands are those of the EQ, so
/// what a kill key removes is what its colour shows.
pub type Bin = [u8; 3];

/// Turns audio into [`Bin`]s, piece by piece as it is decoded.
#[derive(Debug)]
pub struct WaveformBuilder {
    split: BandSplit,
    rate: u64,
    frame: u64,
    /// The frame the open bin ends before.
    bin_end: u64,
    bins: u64,
    peaks: [f64; 3],
}

impl WaveformBuilder {
    pub fn new(sample_rate: u32) -> Self {
        let rate = u64::from(sample_rate.max(1));
        let mut builder = Self {
            split: BandSplit::new(sample_rate.max(1)),
            rate,
            frame: 0,
            bin_end: 0,
            bins: 0,
            peaks: [0.0; 3],
        };
        builder.bin_end = builder.end_of(0);
        builder
    }

    /// Bins need not be a whole number of frames long (220.5 at 44.1 kHz), so each edge is worked
    /// out from the start of the track and the picture never drifts.
    fn end_of(&self, bin: u64) -> u64 {
        ((bin + 1) * self.rate).div_ceil(u64::from(BINS_PER_SECOND))
    }

    /// Adds audio and appends every bin it completes to `out`.
    pub fn push(&mut self, frames: impl IntoIterator<Item = [f32; 2]>, out: &mut Vec<Bin>) {
        for frame in frames {
            let bands = self.split.run(frame.map(f64::from));
            for (peak, [left, right]) in self.peaks.iter_mut().zip(bands) {
                *peak = peak.max(left.abs()).max(right.abs());
            }
            self.frame += 1;
            if self.frame >= self.bin_end {
                self.close(out);
            }
        }
        self.split.tidy();
    }

    /// Ends the track: the last bin may be shorter than the others.
    pub fn finish(mut self, out: &mut Vec<Bin>) {
        let opened = if self.bins == 0 {
            0
        } else {
            self.end_of(self.bins - 1)
        };
        if self.frame > opened {
            self.close(out);
        }
    }

    fn close(&mut self, out: &mut Vec<Bin>) {
        out.push(self.peaks.map(|peak| (peak * 255.0).round() as u8));
        self.peaks = [0.0; 3];
        self.bins += 1;
        self.bin_end = self.end_of(self.bins);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn summary(rate: u32, frames: &[[f32; 2]], piece: usize) -> Vec<Bin> {
        let mut builder = WaveformBuilder::new(rate);
        let mut out = Vec::new();
        for part in frames.chunks(piece) {
            builder.push(part.iter().copied(), &mut out);
        }
        builder.finish(&mut out);
        out
    }

    fn tone(rate: u32, hz: f64, seconds: f64) -> Vec<[f32; 2]> {
        (0..(seconds * f64::from(rate)) as usize)
            .map(|i| {
                let t = i as f64 / f64::from(rate);
                [(0.5 * (std::f64::consts::TAU * hz * t).sin()) as f32; 2]
            })
            .collect()
    }

    #[test]
    fn every_five_milliseconds_get_a_bin_at_any_rate_and_piece_size() {
        for rate in [44_100, 48_000, 96_000] {
            let audio = tone(rate, 440.0, 3.0);
            let whole = summary(rate, &audio, usize::MAX);
            assert_eq!(whole.len(), 600, "at {rate}");
            // The filters are tidied per piece, which only touches silence.
            assert_eq!(whole, summary(rate, &audio, 777));
        }
        // A started bin counts.
        assert_eq!(summary(48_000, &[[0.0; 2]; 241], 100).len(), 2);
        assert_eq!(summary(48_000, &[[0.0; 2]; 240], 100).len(), 1);
        assert!(summary(48_000, &[], 1).is_empty());
    }

    #[test]
    fn each_band_shows_in_its_own_colour() {
        for (hz, band) in [(60.0, 0), (800.0, 1), (9_000.0, 2)] {
            let bins = summary(44_100, &tone(44_100, hz, 1.0), 4_096);
            // Bass takes several bins to turn once, so look at the loudest of a stretch.
            let peak = |b: usize| bins[100..120].iter().map(|bin| bin[b]).max().unwrap_or(0);
            assert!((124..=130).contains(&peak(band)), "{hz} Hz: {}", peak(band));
            for other in (0..3).filter(|&b| b != band) {
                assert!(
                    peak(other) < 5,
                    "{hz} Hz leaks {} into {other}",
                    peak(other)
                );
            }
        }
    }

    #[test]
    fn a_click_lands_in_its_bin_and_sides_do_not_cancel() {
        let mut audio = vec![[0.0f32; 2]; 48_000];
        // Opposite polarity: a mono mix would lose it.
        audio[24_010] = [0.9, -0.9];
        let bins = summary(48_000, &audio, 1_000);
        let loudest = (0..bins.len()).max_by_key(|&i| bins[i][2]);
        assert_eq!(loudest, Some(100));
        assert!(bins[..100].iter().all(|bin| *bin == [0; 3]));
    }

    #[test]
    fn too_loud_or_broken_audio_stays_in_range() {
        let mut audio = vec![[4.0f32, -4.0]; 4_800];
        audio[100] = [f32::NAN, f32::INFINITY];
        assert_eq!(summary(48_000, &audio, 4_800).len(), 20);
    }
}
