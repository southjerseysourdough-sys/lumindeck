//! A delay line that can be emptied without touching its memory.

/// Keeps the last frames of `N` lanes of sound.
#[derive(Debug)]
pub(crate) struct DelayLine<const N: usize> {
    frames: Box<[[f32; N]]>,
    /// Where the next frame goes.
    at: usize,
    /// Frames written since it was last emptied. Older ones read as silence.
    filled: usize,
}

impl<const N: usize> DelayLine<N> {
    /// Room for delays of up to `longest` frames.
    pub(crate) fn new(longest: usize) -> Self {
        let mut frames = vec![[0.0; N]; longest.max(1)].into_boxed_slice();
        // Memory that was never written may only be handed out by the system at its first use,
        // which would be on the audio thread.
        frames.fill(std::hint::black_box([0.0; N]));
        Self {
            frames,
            at: 0,
            filled: 0,
        }
    }

    pub(crate) fn longest(&self) -> usize {
        self.frames.len()
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.filled == 0
    }

    pub(crate) fn clear(&mut self) {
        self.filled = 0;
    }

    /// The frame written `delay` frames before the next one, from 1.
    #[inline]
    pub(crate) fn read(&self, delay: usize) -> [f32; N] {
        if delay == 0 || delay > self.filled {
            return [0.0; N];
        }
        let index = if delay <= self.at {
            self.at - delay
        } else {
            self.at + self.frames.len() - delay
        };
        self.frames.get(index).copied().unwrap_or([0.0; N])
    }

    #[inline]
    pub(crate) fn push(&mut self, frame: [f32; N]) {
        // A NaN or a denormal number would stay in a loop for ever.
        let tidy = |s: f32| {
            if s.is_finite() && s.abs() > 1e-20 {
                s
            } else {
                0.0
            }
        };
        if let Some(slot) = self.frames.get_mut(self.at) {
            *slot = frame.map(tidy);
        }
        self.at = if self.at + 1 >= self.frames.len() {
            0
        } else {
            self.at + 1
        };
        self.filled = (self.filled + 1).min(self.frames.len());
    }
}
