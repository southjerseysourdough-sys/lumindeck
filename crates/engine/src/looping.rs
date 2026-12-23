//! Loops, as a way of reading a track.
//!
//! A looped track is read as if its loop repeated forever: positions past the end fall back into
//! the loop. The last moments before the end fade into what comes just before the start, so the
//! sound is already there when the playhead goes back and nothing clicks. Key lock reads ahead of
//! the playhead through the same function, so it needs to know nothing about loops.

use crate::renderer::cubic;
use crate::track::TrackBuffer;

/// Length of the fade at the seam, and between two ways of reading, in frames.
pub const SEAM: f64 = 240.0;
/// Shortest loop, in frames: about a 1/16 beat at the fastest tempos.
pub const SHORTEST: f64 = 600.0;

/// A stretch of track that repeats, in frames.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Loop {
    pub start: f64,
    pub end: f64,
}

impl Loop {
    /// `None` if this is no usable loop.
    pub fn new(start: f64, end: f64) -> Option<Self> {
        // Written so that NaN fails too.
        let fits = start >= 0.0 && end.is_finite() && end - start >= SHORTEST;
        fits.then_some(Self { start, end })
    }

    pub fn len(&self) -> f64 {
        self.end - self.start
    }

    pub fn contains(&self, position: f64) -> bool {
        (self.start..self.end).contains(&position)
    }

    /// Where the audio for `position` is: past the end it is back in the loop.
    pub fn place(&self, position: f64) -> f64 {
        if position < self.end {
            position
        } else {
            self.start + (position - self.start) % self.len()
        }
    }

    fn seam(&self) -> f64 {
        SEAM.min(self.len() / 4.0)
    }

    /// Reading up to `position` is not touched by the end of the loop.
    pub fn is_clear_at(&self, position: f64) -> bool {
        position < self.end - self.seam()
    }
}

/// The readable part of a track during one block, and how it repeats.
#[derive(Clone, Copy)]
pub struct Source<'a> {
    pub track: &'a TrackBuffer,
    pub ready: usize,
    pub complete: bool,
    pub looped: Option<Loop>,
}

impl Source<'_> {
    /// All audio before `end` can be read, or never will be.
    pub fn has(&self, end: f64) -> bool {
        // Two frames of margin for the interpolation.
        let end = self.looped.map_or(end, |l| end.min(l.end));
        self.complete || end + 2.0 <= self.ready as f64
    }

    #[inline]
    pub fn read(&self, position: f64) -> [f32; 2] {
        self.read_with(position, |at| cubic(self.track, at, self.ready))
    }

    /// Like [`read`](Self::read), with another way to read the track at a position.
    #[inline]
    pub fn read_with(&self, position: f64, read: impl Fn(f64) -> [f32; 2]) -> [f32; 2] {
        let Some(l) = self.looped else {
            return read(position);
        };
        let position = l.place(position);
        let sound = read(position);
        if l.is_clear_at(position) {
            return sound;
        }
        let next = read(position - l.len());
        let amount = 1.0 - (l.end - position) / l.seam();
        mix(sound, next, amount as f32)
    }
}

#[inline]
pub fn mix(from: [f32; 2], to: [f32; 2], amount: f32) -> [f32; 2] {
    std::array::from_fn(|c| from[c] + (to[c] - from[c]) * amount)
}

/// What the deck was playing before it changed course, still fading out.
#[derive(Debug, Clone, Copy)]
pub struct Tail {
    pub looped: Option<Loop>,
    /// Where it would be now, less where the deck is.
    pub offset: f64,
    /// Frames of fade left.
    pub left: f64,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::track::TrackWriter;
    use std::sync::Arc;

    #[test]
    fn positions_past_the_end_fall_back_into_the_loop() {
        let l = Loop::new(1_000.0, 3_000.0).unwrap();
        assert_eq!(l.place(500.0), 500.0);
        assert_eq!(l.place(2_999.5), 2_999.5);
        assert_eq!(l.place(3_000.0), 1_000.0);
        assert_eq!(l.place(7_250.5), 1_250.5);
        for (start, end) in [
            (0.0, 10.0),
            (-1.0, 5_000.0),
            (9_000.0, 1.0),
            (f64::NAN, 9e9),
        ] {
            assert_eq!(Loop::new(start, end), None);
        }
    }

    #[test]
    fn the_seam_is_smooth_whatever_the_loop_cuts_through() {
        let track = Arc::new(TrackBuffer::new(48_000, 20_000));
        let mut w = TrackWriter::new(Arc::clone(&track));
        let audio: Vec<f32> = (0..20_000)
            .flat_map(|i| [(f64::from(i) * 0.02).sin() as f32; 2])
            .collect();
        w.push_interleaved(&audio);
        w.finish();
        let source = Source {
            track: &track,
            ready: 20_000,
            complete: true,
            looped: Loop::new(5_000.3, 9_111.7),
        };
        let mut last = source.read(4_000.0)[0];
        for i in 1..20_000 {
            let now = source.read(4_000.0 + f64::from(i))[0];
            assert!((now - last).abs() < 0.03, "step {} at {i}", now - last);
            last = now;
        }
    }
}
