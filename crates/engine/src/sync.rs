//! Keeps decks in time with a leader: same tempo, beats on beats.
//!
//! A synced deck takes its speed from the leader and the two beat grids. What is left of a phase
//! error is steered out by changing that speed by less than one percent; a large one, after a jump
//! or a start, is fixed at once by moving the playhead. What a hand does to either record, a nudge
//! or a scratch, is meant that way: the deck then keeps the offset it was left with.

/// Beats of a track, in frames.
#[derive(Debug)]
pub struct BeatGrid(Box<[f64]>);

/// A playhead on a beat grid.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Beat {
    /// Beat number, with fractions.
    pub at: f64,
    /// Length of a beat around here, in frames.
    pub length: f64,
}

/// Beats to either side that count for the length of one.
const AROUND: usize = 8;

impl BeatGrid {
    /// `None` if these are not at least two beats in order.
    pub fn new(mut frames: Vec<f64>) -> Option<Self> {
        // A first beat just before the track is given as 0. Put it back, or the first beats would
        // seem to be faster than the rest.
        if let [first, second, third, ..] = frames.as_mut_slice()
            && *first == 0.0
        {
            *first = first.min(2.0 * *second - *third);
        }
        let ordered = frames.windows(2).all(|pair| pair[1] - pair[0] >= 1.0);
        let finite = frames.iter().all(|f| f.is_finite());
        (frames.len() >= 2 && ordered && finite).then(|| Self(frames.into()))
    }

    /// Where a beat number is; the reverse of [`beat`](Self::beat).
    pub fn frame(&self, at: f64) -> f64 {
        let last = self.0.len().saturating_sub(2);
        let n = (at.floor().max(0.0) as usize).min(last);
        let get = |i: usize| self.0.get(i).copied().unwrap_or(0.0);
        get(n) + (at - n as f64) * (get(n + 1) - get(n))
    }

    /// Goes on evenly past both ends.
    pub fn beat(&self, position: f64) -> Beat {
        let beats = &self.0;
        let last = beats.len().saturating_sub(2);
        let n = beats
            .partition_point(|&b| b <= position)
            .saturating_sub(1)
            .min(last);
        let get = |i: usize| beats.get(i).copied().unwrap_or(0.0);
        let (from, to) = (n.saturating_sub(AROUND), (n + AROUND).min(last + 1));
        Beat {
            at: n as f64 + (position - get(n)) / (get(n + 1) - get(n)),
            length: (get(to) - get(from)) / (to - from) as f64,
        }
    }
}

/// Speed change per second of error, and the most it may be.
const STEER: f64 = 2.0;
const STEER_LIMIT: f64 = 0.01;
/// Errors above this many seconds are fixed with a jump.
const JUMP_ABOVE_S: f64 = 0.010;
/// How much closer to normal speed another tempo ratio has to be, as a logarithm.
const FOLD_MARGIN: f64 = 0.1;

/// The sync switch of a deck and how it follows.
#[derive(Debug, Clone, Copy)]
pub struct Follow {
    pub on: bool,
    /// Beats of this deck per beat of the leader: 1, or 2 or 1/2 for double and half tempo.
    fold: f64,
    /// Beats this deck was put ahead of the leader by hand.
    offset: f64,
    /// Goes back to beat on beat at the next chance.
    pub fresh: bool,
    /// A hand is or was on one of the records.
    pub by_hand: bool,
}

impl Default for Follow {
    fn default() -> Self {
        Self {
            on: false,
            fold: 1.0,
            offset: 0.0,
            fresh: true,
            by_hand: false,
        }
    }
}

/// What to do about a phase error.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Correction {
    /// Multiply the speed by this.
    Steer(f64),
    /// Move the playhead by this many frames.
    Jump(f64),
}

impl Follow {
    /// Speed that gives this deck the leader's tempo.
    pub fn speed(&mut self, own: Beat, leader: Beat, leader_speed: f64) -> f64 {
        let speed = |fold: f64| fold * leader_speed * own.length / leader.length;
        let far = |fold: f64| speed(fold).max(1e-6).ln().abs();
        for fold in [1.0, 0.5, 2.0] {
            if far(fold) + FOLD_MARGIN < far(self.fold) {
                self.fold = fold;
            }
        }
        speed(self.fold)
    }

    /// Beats after which the two grids look the same again.
    fn period(&self) -> f64 {
        self.fold.min(1.0)
    }

    /// Frames from one place that is in time to the next.
    pub fn step(&self, own: Beat) -> f64 {
        self.period() * own.length
    }

    pub fn correct(&mut self, own: Beat, leader: Beat, sample_rate: f64) -> Correction {
        let period = self.period();
        let wrap = |beats: f64| beats - (beats / period).round() * period;
        let error = own.at - leader.at * self.fold;
        if self.fresh {
            self.offset = 0.0;
        } else if self.by_hand {
            self.offset = wrap(error);
        }
        self.fresh = false;
        self.by_hand = false;
        let frames = wrap(error - self.offset) * own.length;
        let seconds = frames / sample_rate;
        if seconds.abs() > JUMP_ABOVE_S {
            Correction::Jump(-frames)
        } else {
            Correction::Steer(1.0 - (seconds * STEER).clamp(-STEER_LIMIT, STEER_LIMIT))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn grid(first: f64, length: f64) -> BeatGrid {
        BeatGrid::new((0..64).map(|n| first + f64::from(n) * length).collect()).unwrap()
    }

    #[test]
    fn a_grid_goes_on_past_both_ends_and_rejects_nonsense() {
        let g = grid(1_000.0, 500.0);
        for (position, at) in [
            (1_000.0, 0.0),
            (1_750.0, 1.5),
            (0.0, -2.0),
            (51_000.0, 100.0),
        ] {
            let beat = g.beat(position);
            assert!((beat.at - at).abs() < 1e-9 && (beat.length - 500.0).abs() < 1e-9);
            assert!((g.frame(at) - position).abs() < 1e-9);
        }
        let cut = BeatGrid::new(vec![0.0, 480.0, 980.0, 1_480.0]).unwrap();
        assert_eq!(
            cut.beat(480.0),
            Beat {
                at: 1.0,
                length: 500.0
            }
        );
        for bad in [vec![], vec![1.0], vec![5.0, 1.0], vec![0.0, f64::NAN]] {
            assert!(BeatGrid::new(bad).is_none());
        }
    }

    #[test]
    fn double_and_half_tempo_are_taken_as_the_same() {
        let (slow, fast) = (grid(0.0, 40_000.0).beat(0.0), grid(0.0, 20_500.0).beat(0.0));
        let mut follow = Follow::default();
        assert!((follow.speed(slow, fast, 1.0) - 0.9756).abs() < 1e-3);
        assert_eq!(follow.period(), 0.5);
        assert!((Follow::default().speed(fast, slow, 1.0) - 1.025).abs() < 1e-3);
    }

    #[test]
    fn jumps_far_steers_near_and_keeps_what_a_hand_did() {
        let g = grid(0.0, 24_000.0);
        let mut follow = Follow::default();
        let steers = |correction, wanted: f64| {
            assert!(matches!(correction, Correction::Steer(by) if (by - wanted).abs() < 1e-9));
        };
        let at = |frames: f64| g.beat(240_000.0 + frames);
        let Correction::Jump(by) = follow.correct(at(20_000.0), at(0.0), 48_000.0) else {
            panic!("a sixth of a beat is far");
        };
        assert!((by - 4_000.0).abs() < 1e-6, "the short way: {by}");
        steers(follow.correct(at(48.0), at(0.0), 48_000.0), 0.998);
        follow.by_hand = true;
        steers(follow.correct(at(3_000.0), at(0.0), 48_000.0), 1.0);
        // It stays there until the deck is started or moved again.
        steers(follow.correct(at(27_000.0), at(24_000.0), 48_000.0), 1.0);
        follow.fresh = true;
        assert!(matches!(
            follow.correct(at(3_000.0), at(0.0), 48_000.0),
            Correction::Jump(_)
        ));
    }
}
