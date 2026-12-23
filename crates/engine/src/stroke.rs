//! A scratch stroke made by a key, moved the way a hand moves a record.
//!
//! A key only says "down" and "up", so the engine makes the movement. While the key is held the
//! record goes a hand's width away from where it was taken, and when it comes up the record goes
//! back there. The speed rises and falls within every stroke, which is what gives a scratch its
//! sound, and every stroke crosses the same bit of the track, however uneven the fingers are.

/// Shortest full stroke, in output frames.
const SHORTEST: f64 = 480.0;

#[derive(Debug, Clone, Copy)]
pub struct Stroke {
    /// Where the hand took the record.
    home: f64,
    /// Length of a full stroke in track frames.
    reach: f64,
    from: f64,
    to: f64,
    /// Speed at the start and at the end, in track frames per output frame.
    start_speed: f64,
    end_speed: f64,
    /// Length and progress, in output frames.
    frames: f64,
    at: f64,
    /// The hand lets go when it arrives.
    leaves: bool,
}

impl Stroke {
    /// A hand on a record that stands at `home`.
    pub fn resting(home: f64) -> Self {
        Self {
            home,
            reach: 0.0,
            from: home,
            to: home,
            start_speed: 0.0,
            end_speed: 0.0,
            frames: 1.0,
            at: 1.0,
            leaves: false,
        }
    }

    pub fn home(&self) -> f64 {
        self.home
    }

    /// Turns toward `to` from wherever the record is and however fast it goes. A stroke of `reach`
    /// takes `frames`; a shorter one takes less, as if by the same strength.
    pub fn go(&mut self, position: f64, speed: f64, to: f64, reach: f64, frames: f64) {
        if reach > 0.0 {
            self.reach = reach;
        }
        let share = if self.reach > 0.0 {
            (to - position).abs() / self.reach
        } else {
            0.0
        };
        self.from = position;
        self.to = to;
        self.start_speed = speed;
        self.end_speed = 0.0;
        // Whole frames, or the last step would be a short one and the pitch would drop on it.
        self.frames = (frames.max(SHORTEST) * share.sqrt().clamp(0.4, 1.5)).round();
        self.at = 0.0;
        self.leaves = false;
    }

    /// Lets go at the end of this stroke. A record that already goes the way the motor turns is
    /// handed over at the speed of the motor, so that the music runs on without a dip.
    pub fn leave(&mut self, motor: f64) {
        self.leaves = true;
        if (self.to - self.from) * motor > 0.0 {
            self.end_speed = motor;
        }
    }

    pub fn is_over(&self) -> bool {
        self.at >= self.frames
    }

    pub fn leaves(&self) -> bool {
        self.leaves
    }

    pub fn end_speed(&self) -> f64 {
        self.end_speed
    }

    /// The track was moved under the hand.
    pub fn shift(&mut self, by: f64) {
        self.home += by;
        self.from += by;
        self.to += by;
    }

    /// Where the record is one output frame later: a cubic between both ends and their speeds.
    #[inline]
    pub fn step(&mut self) -> f64 {
        self.at = (self.at + 1.0).min(self.frames);
        let t = self.at / self.frames;
        let (t2, t3) = (t * t, t * t * t);
        let way = 3.0 * t2 - 2.0 * t3;
        self.from
            + (self.to - self.from) * way
            + self.frames * self.start_speed * (t3 - 2.0 * t2 + t)
            + self.frames * self.end_speed * (t3 - t2)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(stroke: &mut Stroke, mut position: f64) -> (f64, Vec<f64>) {
        let mut speeds = Vec::new();
        while !stroke.is_over() {
            let next = stroke.step();
            speeds.push(next - position);
            position = next;
        }
        (position, speeds)
    }

    #[test]
    fn a_stroke_swells_and_fades_like_a_hand() {
        let mut s = Stroke::resting(50_000.0);
        s.go(50_000.0, 0.0, 38_000.0, 12_000.0, 6_000.0);
        let (end, speeds) = run(&mut s, 50_000.0);
        assert!((end - 38_000.0).abs() < 1e-6);
        let top = speeds.iter().fold(0.0_f64, |a, v| a.max(v.abs()));
        assert!(
            (top - 3.0).abs() < 0.01,
            "one and a half times the mean: {top}"
        );
        assert!(speeds[0].abs() < 0.01 && speeds[speeds.len() - 1].abs() < 0.01);
        assert!(speeds.iter().all(|v| *v <= 0.0), "one direction only");
    }

    #[test]
    fn turning_round_halfway_never_jumps_in_speed() {
        let mut s = Stroke::resting(50_000.0);
        s.go(50_000.0, 1.0, 38_000.0, 12_000.0, 6_000.0);
        let (mut position, mut speed) = (50_000.0, 1.0);
        for i in 0..20_000 {
            if i == 2_500 {
                s.go(position, speed, s.home(), 0.0, 6_000.0);
                s.leave(1.0);
            }
            if s.is_over() {
                break;
            }
            let next = s.step();
            assert!((next - position - speed).abs() < 0.01, "at {i}");
            speed = next - position;
            position = next;
        }
        assert!((position - 50_000.0).abs() < 1e-6, "back home: {position}");
        assert!((speed - 1.0).abs() < 0.01, "into the music: {speed}");
    }

    #[test]
    fn a_hand_that_comes_back_against_the_motor_stops_first() {
        let mut s = Stroke::resting(50_000.0);
        s.go(62_000.0, 0.0, 50_000.0, 12_000.0, 6_000.0);
        s.leave(1.0);
        let (_, speeds) = run(&mut s, 62_000.0);
        assert!(speeds.iter().all(|v| *v <= 0.0));
        assert_eq!(s.end_speed(), 0.0);
    }
}
