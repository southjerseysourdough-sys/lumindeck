//! How loud a track is as a whole, in LUFS (EBU R 128): quiet passages are left out and each
//! frequency counts as much as the ear hears it.

use ebur128::{EbuR128, Mode};

/// Frames handed to the meter at a time.
const PIECE: usize = 4096;

pub struct Meter {
    /// `None` if the meter cannot work at this rate or has failed.
    meter: Option<EbuR128>,
    waiting: Vec<f32>,
}

impl Meter {
    pub fn new(sample_rate: u32) -> Self {
        Self {
            // The histogram keeps memory small however long the track is.
            meter: EbuR128::new(2, sample_rate, Mode::I | Mode::HISTOGRAM).ok(),
            waiting: Vec::with_capacity(PIECE * 2),
        }
    }

    #[inline]
    pub fn push(&mut self, frame: [f32; 2]) {
        self.waiting
            .extend(frame.map(|x| if x.is_finite() { x } else { 0.0 }));
        if self.waiting.len() >= PIECE * 2 {
            self.hand_over();
        }
    }

    fn hand_over(&mut self) {
        if let Some(meter) = &mut self.meter
            && meter.add_frames_f32(&self.waiting).is_err()
        {
            self.meter = None;
        }
        self.waiting.clear();
    }

    /// `None` for silence and for sounds under 0.4 s.
    pub fn finish(mut self) -> Option<f64> {
        self.hand_over();
        self.meter?
            .loudness_global()
            .ok()
            .filter(|lufs| lufs.is_finite())
    }
}

impl std::fmt::Debug for Meter {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Meter").finish_non_exhaustive()
    }
}
