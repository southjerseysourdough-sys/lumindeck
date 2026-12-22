use biquad::{Coefficients, Q_BUTTERWORTH_F64, Type};

use crate::{Frame, tidy};

/// One stereo second-order filter (transposed direct form II). Coefficients come from the
/// `biquad` crate.
#[derive(Debug, Clone)]
pub(crate) struct Section {
    c: Coefficients<f64>,
    s1: Frame,
    s2: Frame,
}

impl Section {
    pub(crate) fn new(kind: Type<f64>, sample_rate: u32, hz: f64) -> Self {
        let nyquist = f64::from(sample_rate.max(1)) / 2.0;
        let c = Coefficients::from_normalized_params(
            kind,
            (hz / nyquist).clamp(0.0001, 0.9),
            Q_BUTTERWORTH_F64,
        )
        // The arguments above are always in range; a wire is the harmless answer if not.
        .unwrap_or(Coefficients {
            a1: 0.0,
            a2: 0.0,
            b0: 1.0,
            b1: 0.0,
            b2: 0.0,
        });
        Self {
            c,
            s1: [0.0; 2],
            s2: [0.0; 2],
        }
    }

    #[inline]
    pub(crate) fn run(&mut self, x: Frame) -> Frame {
        let c = &self.c;
        std::array::from_fn(|i| {
            let y = c.b0 * x[i] + self.s1[i];
            self.s1[i] = c.b1 * x[i] - c.a1 * y + self.s2[i];
            self.s2[i] = c.b2 * x[i] - c.a2 * y;
            y
        })
    }

    pub(crate) fn tidy(&mut self) {
        tidy(&mut self.s1);
        tidy(&mut self.s2);
    }
}
