//! Turntable physics for one deck: how fast the record moves under the stylus.
//!
//! Velocity is in track frames per output frame (1.0 = normal speed, negative = backwards). Three
//! things can drive it:
//!
//! - **Hand.** While the record is grabbed it follows the hand's target position through a
//!   critically damped filter: smooth, no overshoot, and quick enough to feel direct.
//! - **Motor.** A slipmat platter keeps turning under the record. Once released, slip friction
//!   pulls the record toward the motor speed within a few tens of milliseconds, so release-to-play
//!   and backspins come from the same rule.
//! - **Coast.** A released record on a stopped deck slows down through friction alone.
//!
//! Every step is a few multiplies with no allocation, so it runs per sample on the audio thread.

/// Hand follower bandwidth in hertz. Higher feels tighter but turns coarse mouse steps into
/// zipper noise. Tuned in the phase 4 listening tests.
const HAND_HZ: f64 = 30.0;
/// Time for the record to catch up with the motor after release, in seconds.
const MOTOR_TAU_S: f64 = 0.012;
/// Time for a freely coasting record to lose most of its speed, in seconds.
const COAST_TAU_S: f64 = 0.35;
/// Below this speed a coasting record counts as stopped.
pub const STOPPED: f64 = 0.002;
/// Speed (fraction of normal) at which a slow record reaches full volume. Below it the gain
/// falls with speed, so a held record is silent instead of holding a DC level.
const FULL_VOLUME_SPEED: f64 = 0.05;

/// What drives the record this sample.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Drive {
    /// A hand holds the record and pulls it toward this track position (frames).
    Hand(f64),
    /// The motor pulls the record toward this speed.
    Motor(f64),
    /// The motor starts up: it brings the record to `speed`, gaining at most `by` per output frame.
    Start { speed: f64, by: f64 },
    /// Nothing drives it; friction slows it down.
    Coast,
    /// Keep the current speed exactly (used while a pause fades out).
    Hold,
    /// A brake takes this much speed away per output frame until the record stands still.
    Brake(f64),
}

#[derive(Debug, Clone, Copy)]
pub struct Platter {
    velocity: f64,
    /// Follower stiffness in radians per output sample.
    hand_k: f64,
    motor_slip: f64,
    coast_slip: f64,
}

impl Platter {
    pub fn new(sample_rate: u32) -> Self {
        let rate = f64::from(sample_rate.max(1));
        let slip = |tau: f64| 1.0 - (-1.0 / (tau * rate)).exp();
        Self {
            velocity: 1.0,
            hand_k: std::f64::consts::TAU * HAND_HZ / rate,
            motor_slip: slip(MOTOR_TAU_S),
            coast_slip: slip(COAST_TAU_S),
        }
    }

    pub fn velocity(&self) -> f64 {
        self.velocity
    }

    pub fn set_velocity(&mut self, velocity: f64) {
        self.velocity = velocity;
    }

    /// Where a hand that lands on the record now should aim so the record comes to rest without
    /// overshooting: a critically damped follower with error `v / k` stops exactly on target.
    pub fn landing_target(&self, position: f64) -> f64 {
        position + self.velocity / self.hand_k
    }

    /// Where a hand that takes the record along should aim, so that it goes on at its speed until
    /// the hand changes it: the follower trails a moving target by `2 v / k`.
    pub fn carrying_target(&self, position: f64) -> f64 {
        position + 2.0 * self.velocity / self.hand_k
    }

    /// Advances `position` by one output frame and returns the speed used.
    #[inline]
    pub fn step(&mut self, position: &mut f64, drive: Drive) -> f64 {
        match drive {
            Drive::Hand(target) => {
                let k = self.hand_k;
                self.velocity += k * k * (target - *position) - 2.0 * k * self.velocity;
            }
            Drive::Motor(speed) => {
                self.velocity += (speed - self.velocity) * self.motor_slip;
                if (speed - self.velocity).abs() < 1e-9 {
                    self.velocity = speed;
                }
            }
            Drive::Start { speed, by } => {
                self.velocity += (speed - self.velocity).clamp(-by, by);
                if (speed - self.velocity).abs() < 1e-9 {
                    self.velocity = speed;
                }
            }
            Drive::Coast => self.velocity -= self.velocity * self.coast_slip,
            Drive::Hold => {}
            Drive::Brake(by) => {
                self.velocity -= self.velocity.clamp(-by, by);
            }
        }
        *position += self.velocity;
        if *position < 0.0 {
            *position = 0.0;
            self.velocity = self.velocity.max(0.0);
        }
        self.velocity
    }
}

/// Volume for a record moving at `speed`: full at normal speeds, fading to silence as it stops.
#[inline]
pub fn speed_gain(speed: f64) -> f32 {
    (speed.abs() / FULL_VOLUME_SPEED).min(1.0) as f32
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: u32 = 48_000;

    fn run(platter: &mut Platter, position: &mut f64, drive: Drive, frames: usize) {
        for _ in 0..frames {
            platter.step(position, drive);
        }
    }

    #[test]
    fn motor_plays_at_the_requested_speed() {
        let mut p = Platter::new(RATE);
        let mut pos = 0.0;
        run(&mut p, &mut pos, Drive::Motor(1.0), 48_000);
        assert!((pos - 48_000.0).abs() < 1e-6);
        run(&mut p, &mut pos, Drive::Motor(1.08), 48_000 * 2);
        assert!((p.velocity() - 1.08).abs() < 1e-9);
    }

    #[test]
    fn a_hand_landing_on_a_playing_record_stops_it_without_overshoot() {
        let mut p = Platter::new(RATE);
        let mut pos = 1000.0;
        let target = p.landing_target(pos);
        let mut furthest: f64 = pos;
        run(&mut p, &mut pos, Drive::Hand(target), 4800);
        for _ in 0..4800 {
            p.step(&mut pos, Drive::Hand(target));
            furthest = furthest.max(pos);
        }
        assert!(p.velocity().abs() < 1e-3);
        assert!(furthest <= target + 0.5, "overshot: {furthest} > {target}");
    }

    #[test]
    fn a_hand_that_takes_the_record_along_changes_its_speed_without_a_dip() {
        let mut p = Platter::new(RATE);
        let mut pos = 1000.0;
        let mut target = p.carrying_target(pos);
        for _ in 0..4800 {
            target += 1.5;
            let v = p.step(&mut pos, Drive::Hand(target));
            assert!((1.0 - 1e-9..=1.5 + 1e-9).contains(&v), "{v}");
        }
        assert!((p.velocity() - 1.5).abs() < 1e-3);
    }

    #[test]
    fn a_stroke_forward_and_back_returns_to_the_same_place() {
        let mut p = Platter::new(RATE);
        let mut pos = 10_000.0;
        p.set_velocity(0.0);
        let start = pos;
        // Forward a quarter turn (0.45 s of audio) over 100 ms, then back over 100 ms.
        let travel = 0.45 * f64::from(RATE);
        let steps = 4800;
        let mut target = start;
        let mut max_speed: f64 = 0.0;
        for i in 0..steps * 2 {
            target += if i < steps { travel } else { -travel } / steps as f64;
            let v = p.step(&mut pos, Drive::Hand(target));
            max_speed = max_speed.max(v.abs());
        }
        run(&mut p, &mut pos, Drive::Hand(target), 9600);
        assert!(
            (pos - start).abs() < 1.0,
            "ended at {pos}, started at {start}"
        );
        assert!(max_speed > 3.0, "a fast stroke plays fast: {max_speed}");
    }

    #[test]
    fn release_catches_the_motor_and_a_backspin_recovers() {
        let mut p = Platter::new(RATE);
        let mut pos = 100_000.0;
        p.set_velocity(-6.0);
        run(
            &mut p,
            &mut pos,
            Drive::Motor(1.0),
            (0.3 * f64::from(RATE)) as usize,
        );
        assert!((p.velocity() - 1.0).abs() < 1e-3);
    }

    #[test]
    fn coasting_slows_to_a_stop_and_the_start_of_the_track_is_a_wall() {
        let mut p = Platter::new(RATE);
        let mut pos = 48_000.0;
        p.set_velocity(2.0);
        run(&mut p, &mut pos, Drive::Coast, 48_000 * 3);
        assert!(p.velocity() < STOPPED);

        let mut pos = 10.0;
        p.set_velocity(-1.0);
        run(&mut p, &mut pos, Drive::Hold, 100);
        assert_eq!(pos, 0.0);
        assert_eq!(p.velocity(), 0.0);
    }

    #[test]
    fn speed_gain_silences_a_held_record() {
        assert_eq!(speed_gain(0.0), 0.0);
        assert_eq!(speed_gain(1.0), 1.0);
        assert_eq!(speed_gain(-3.0), 1.0);
        assert!((speed_gain(0.025) - 0.5).abs() < 1e-6);
    }
}
