//! Tempo, beat grid, key and loudness. `stratum-dsp` finds them; [`crate::grid`] then lines the beats up with
//! the sound to the millisecond and [`crate::bars`] finds the first beat of the bar.

use stratum_dsp::{AnalysisConfig, analyze_audio};

use crate::loudness::Meter;
use crate::{bars, grid};

/// Longer files are mixes or recordings: they have no single tempo or key, and would need
/// gigabytes to look at.
const LONGEST_SECONDS: usize = 20 * 60;
/// Below this no steady beat was found at all, as in noise or a held chord.
const MIN_GRID_SUPPORT: f32 = 0.3;
const MIN_KEY_CONFIDENCE: f32 = 0.2;

#[derive(Debug, Clone, PartialEq)]
pub struct Tempo {
    pub bpm: f64,
    /// Time of every beat in seconds.
    pub beats: Vec<f64>,
    /// Index of the first beat that starts a bar. Every fourth one after it does too.
    pub first_bar: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Key {
    /// 0 is C, 11 is B.
    pub tonic: u8,
    pub minor: bool,
}

/// `None` where the track has no clear answer.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Facts {
    pub tempo: Option<Tempo>,
    pub key: Option<Key>,
    /// Loudness of the whole track in LUFS.
    pub loudness: Option<f64>,
}

/// Hears a track once, piece by piece as it is decoded. Loudness is measured on the way; the rest
/// needs the whole track, which is kept as mono at 44.1 or 48 kHz.
#[derive(Debug)]
pub struct Listener {
    meter: Meter,
    rate: u32,
    factor: u32,
    sum: f32,
    summed: u32,
    /// `None` once the track has turned out too long.
    samples: Option<Vec<f32>>,
}

impl Listener {
    pub fn new(sample_rate: u32) -> Self {
        let factor = (sample_rate / 44_100).max(1);
        let rate = sample_rate / factor;
        Self {
            meter: Meter::new(sample_rate),
            rate,
            factor,
            sum: 0.0,
            summed: 0,
            samples: Some(Vec::new()),
        }
    }

    pub fn push(&mut self, frames: impl IntoIterator<Item = [f32; 2]>) {
        for [left, right] in frames {
            self.meter.push([left, right]);
            let Some(samples) = &mut self.samples else {
                continue;
            };
            self.sum += left + right;
            self.summed += 1;
            if self.summed == self.factor {
                let mean = self.sum / (2 * self.factor) as f32;
                samples.push(if mean.is_finite() { mean } else { 0.0 });
                (self.sum, self.summed) = (0.0, 0);
            }
        }
        let longest = LONGEST_SECONDS * self.rate as usize;
        if self.samples.as_ref().is_some_and(|s| s.len() > longest) {
            self.samples = None;
        }
    }

    /// Takes a few seconds for a long track.
    pub fn analyse(self) -> Facts {
        Facts {
            loudness: self.meter.finish(),
            ..self
                .samples
                .map(|samples| analyse(&samples, self.rate))
                .unwrap_or_default()
        }
    }
}

fn analyse(samples: &[f32], rate: u32) -> Facts {
    // An error means silence or a file too short to say anything about.
    let Ok(found) = analyze_audio(samples, rate, &AnalysisConfig::default()) else {
        return Facts::default();
    };
    let key = found
        .key
        .filter(|_| found.confidence.key_confidence >= MIN_KEY_CONFIDENCE)
        .map(|key| match key {
            stratum_dsp::Key::Major(tonic) => (tonic, false),
            stratum_dsp::Key::Minor(tonic) => (tonic, true),
        })
        .map(|(tonic, minor)| Key {
            tonic: (tonic % 12) as u8,
            minor,
        });
    let tempo = (found.grid_stability >= MIN_GRID_SUPPORT)
        .then(|| {
            let beats: Vec<f64> = found.beat_grid.beats.iter().map(|&t| t.into()).collect();
            let (bpm, beats) = grid::align(samples, rate, found.bpm.into(), beats)?;
            let first_bar = bars::first_bar(samples, rate, &beats);
            Some(Tempo {
                bpm,
                beats,
                first_bar,
            })
        })
        .flatten();
    Facts {
        tempo,
        key,
        loudness: None,
    }
}
