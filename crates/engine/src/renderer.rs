//! The audio-thread side of the engine.
//!
//! Everything in this module that runs per callback follows the real-time rules: no allocation,
//! no locks, no I/O, no logging, no panics. The only way in is the command queue; the only ways
//! out are the seqlock deck states, atomic counters and the garbage queue (which carries replaced
//! tracks back to a normal thread to be freed).

use lumindeck_dsp::fx::FxBeat;
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Instant;

use crate::keylock::{CHUNK, KeyLock, Motion};
use crate::looping::{Loop, SEAM, Source, Tail, mix};
use crate::mixer::{Channel, Mixer, MixerControl, MixerState};
use crate::platter::{Drive, Platter, STOPPED, speed_gain};
use crate::recording::{TAPE_S, TapeState};
use crate::state::{DeckSnapshot, DeckState, EngineCounters};
use crate::stroke::Stroke;
use crate::stylus::Stylus;
use crate::sync::{Beat, Correction, Follow};
use crate::track::TrackBuffer;

/// Decks the engine is sized for. The mixer phase shows two.
pub const MAX_DECKS: usize = 4;
/// Largest block rendered in one pass; bigger callbacks are split.
pub const MAX_BLOCK_FRAMES: usize = 4096;
/// Fade length for play, pause and seek, in frames (about 5 ms at 48 kHz).
const RAMP_FRAMES: f32 = 256.0;
/// Fade-in when a cue starts, in frames (about 1 ms): cues sit right on a beat, and a slow fade
/// would take the punch out of it.
const CUE_RISE_FRAMES: f32 = 48.0;
const COMMAND_CAPACITY: usize = 256;
const GARBAGE_CAPACITY: usize = 64;

/// Messages from control threads to the audio thread.
#[derive(Debug)]
pub enum EngineCommand {
    Load {
        deck: usize,
        track: Arc<TrackBuffer>,
    },
    Unload {
        deck: usize,
    },
    Play {
        deck: usize,
    },
    Pause {
        deck: usize,
    },
    /// Moves the playhead to a frame position (engine rate).
    Seek {
        deck: usize,
        frame: f64,
    },
    /// The cue button goes down. Playing: stop and go back to the cue. Stopped on the cue: play
    /// until [`CueEnd`](Self::CueEnd). Stopped anywhere else, or held by a hand: put the cue here.
    Cue {
        deck: usize,
        /// Puts a new cue on the nearest beat.
        snap: bool,
    },
    /// A hot cue goes down: jump there. A stopped deck plays from it until
    /// [`CueEnd`](Self::CueEnd).
    HotCue {
        deck: usize,
        frame: f64,
        /// End of the loop to go on in, if the cue is one.
        end: Option<f64>,
        /// A playing deck keeps its beat: it lands up to half a beat beside the cue.
        snap: bool,
    },
    /// The cue or hot cue is let go: a deck that only played because of it goes back to it.
    CueEnd {
        deck: usize,
    },
    /// Repeats a stretch of track from now on. A playhead past its end goes back into it, in time;
    /// so does one just before its start if the deck runs backwards.
    SetLoop {
        deck: usize,
        start: f64,
        end: f64,
    },
    /// Like [`SetLoop`](Self::SetLoop), but [`EndRoll`](Self::EndRoll) carries on where the track
    /// would be without it.
    Roll {
        deck: usize,
        start: f64,
        end: f64,
    },
    EndRoll {
        deck: usize,
    },
    /// Leaves the loop. The deck plays on from where it is.
    ExitLoop {
        deck: usize,
    },
    /// Goes back to the last loop.
    Reloop {
        deck: usize,
    },
    /// Moves the playhead by this many frames without losing the beat.
    Jump {
        deck: usize,
        frames: f64,
    },
    /// Puts the cue at a frame position without moving the record.
    SetCue {
        deck: usize,
        frame: f64,
    },
    /// Motor speed ratio from the pitch fader and 33/45 switch (1.0 = original speed).
    SetPitch {
        deck: usize,
        ratio: f64,
    },
    /// Keeps a deck in time with whichever deck leads. Changing its pitch turns this off again.
    Sync {
        deck: usize,
        on: bool,
    },
    /// Runs the motor backwards, or forwards again. It ends by itself at the start of the track.
    Reverse {
        deck: usize,
        on: bool,
    },
    /// Switches the motor off and lets the record slow to a stop. Again before it stands still:
    /// the motor picks it up.
    Brake {
        deck: usize,
    },
    /// Throws the record backwards and lets it run out. Again before it stands still: the motor
    /// picks it up.
    Spinback {
        deck: usize,
    },
    /// How long the motors of all decks take to bring a record to speed on play, and to brake it,
    /// in seconds. A start of 0 is instant.
    Motor {
        start: f64,
        brake: f64,
    },
    /// A hand lands on the record.
    ScratchGrab {
        deck: usize,
    },
    /// The hand moves the record by this many track frames (negative = backwards).
    ScratchMove {
        deck: usize,
        frames: f64,
    },
    /// A hand takes the record and moves it `reach` track frames away from there (negative =
    /// backwards), where it stays. The next stroke counts from the same place, and one of 0 goes
    /// back there and lets go. A stroke of full length takes `frames` output frames.
    ScratchStroke {
        deck: usize,
        reach: f64,
        frames: f64,
    },
    /// Runs the motor faster or slower than the pitch fader says, to nudge a deck into time.
    /// `ratio` multiplies the pitch; 1.0 ends the bend.
    Bend {
        deck: usize,
        ratio: f64,
    },
    /// Keeps the key when the tempo changes.
    KeyLock {
        deck: usize,
        on: bool,
    },
    /// Moves the key by whole semitones without changing the tempo.
    KeyShift {
        deck: usize,
        semitones: i32,
    },
    /// The hand lets go.
    ScratchRelease {
        deck: usize,
    },
    Mixer(MixerControl),
    /// Copies the master output to the tape, or stops doing so.
    Record {
        on: bool,
    },
    ResetCounters,
}

/// Zero of the engine clock: when this process first created a renderer. Keeping it fixed means
/// timestamps never jump when the engine restarts on another device.
fn clock_epoch() -> Instant {
    static EPOCH: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();
    *EPOCH.get_or_init(Instant::now)
}

/// State shared between the audio thread and everyone else.
#[derive(Debug)]
pub struct Shared {
    pub decks: [DeckState; MAX_DECKS],
    pub(crate) mixer: MixerState,
    pub(crate) tape: TapeState,
    pub counters: EngineCounters,
    pub start: Instant,
}

impl Shared {
    fn new() -> Self {
        Self {
            decks: std::array::from_fn(|_| DeckState::default()),
            mixer: MixerState::default(),
            tape: TapeState::default(),
            counters: EngineCounters::default(),
            start: clock_epoch(),
        }
    }

    /// Nanoseconds from the engine clock's zero to `at`.
    pub fn nanos_since_start(&self, at: Instant) -> u64 {
        u64::try_from(at.saturating_duration_since(self.start).as_nanos()).unwrap_or(u64::MAX)
    }
}

/// Motor speed limits: the slowest is 33⅓ rpm at -50 percent, the fastest leaves room for 45 rpm
/// at +50 percent (1.35 x 1.5).
const PITCH_MIN: f64 = 0.5;
const PITCH_MAX: f64 = 2.1;
/// Furthest a bend may go from the set pitch, either way.
const BEND_LIMIT: f64 = 0.1;

/// How long the brake takes to stop a record unless set otherwise, in seconds.
const BRAKE_S: f64 = 0.9;
/// Longest start and brake times, in seconds.
const MOTOR_LIMIT_S: f64 = 5.0;
/// How fast a spinback throws the record backwards, and how long it takes to run out.
const SPIN_SPEED: f64 = 5.0;
const SPIN_S: f64 = 1.1;
/// How long the hand that throws it stays on the record, in seconds.
const THROW_S: f64 = 0.05;

/// How long the motor takes to start and to brake, in frames.
#[derive(Debug, Clone, Copy)]
struct Motor {
    start: f64,
    brake: f64,
}

/// What slows down a record that nothing drives.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Slide {
    /// Only friction, after a hand let go.
    Free,
    /// A brake, taking this much speed away per frame.
    Brake(f64),
    /// Still being thrown backwards, for this many frames.
    Thrown(u32),
}

/// One output frame of a moving deck: where it plays from and how loud.
#[derive(Debug, Clone, Copy, Default)]
struct Step {
    position: f64,
    gain: f32,
    speed: f64,
}

#[derive(Debug)]
struct Deck {
    track: Option<Arc<TrackBuffer>>,
    position: f64,
    /// The user wants this deck playing.
    intent: bool,
    /// The playhead is moving (true during a fade-out after pause, while grabbed, or coasting).
    running: bool,
    gain: f32,
    target: f32,
    /// Gain per frame while fading in.
    rise: f32,
    pending_seek: Option<f64>,
    platter: Platter,
    /// Tempo ratio the motor drives at.
    pitch: f64,
    /// Temporary multiplier on `pitch` while the deck is being nudged.
    bend: f64,
    /// Where the hand is pulling the record, while it is grabbed.
    hand: Option<f64>,
    /// The movement of that hand, while keys make it.
    stroke: Option<Stroke>,
    /// Without a motor and still sliding.
    coasting: bool,
    slide: Slide,
    reverse: bool,
    motor: Motor,
    /// The motor is still bringing the record to speed.
    starting: bool,
    cue: f64,
    /// Where the deck goes back to when the cue that made it play is let go.
    preview: Option<f64>,
    /// The last loop set, repeating or not.
    last_loop: Option<Loop>,
    looping: bool,
    /// The playhead has come round at least once.
    lapped: bool,
    /// Where the track would be without the roll that is held.
    roll: Option<f64>,
    tail: Option<Tail>,
    /// Multiplier on the speed that keeps a synced deck on the beat.
    steer: f64,
    /// The playhead was moved since sync last looked.
    moved: bool,
}

impl Deck {
    fn new(sample_rate: u32) -> Self {
        Self {
            track: None,
            position: 0.0,
            intent: false,
            running: false,
            gain: 0.0,
            target: 0.0,
            rise: 1.0 / RAMP_FRAMES,
            pending_seek: None,
            platter: Platter::new(sample_rate),
            pitch: 1.0,
            bend: 1.0,
            hand: None,
            stroke: None,
            coasting: false,
            slide: Slide::Free,
            reverse: false,
            motor: Motor {
                start: 0.0,
                brake: BRAKE_S * f64::from(sample_rate),
            },
            starting: false,
            cue: 0.0,
            preview: None,
            last_loop: None,
            looping: false,
            lapped: false,
            roll: None,
            tail: None,
            steer: 1.0,
            moved: true,
        }
    }

    fn play(&mut self) {
        // Pressed while a cue is held, this is what keeps the deck going when it is let go.
        self.preview = None;
        self.rise = 1.0 / RAMP_FRAMES;
        let from = if self.running {
            self.platter.velocity()
        } else {
            0.0
        };
        let starting = self.motor.start > 0.0 && !self.intent && self.hand.is_none();
        self.start();
        if starting && self.intent {
            self.platter.set_velocity(from);
            self.starting = true;
        }
    }

    fn start(&mut self) {
        if self.track.is_none() {
            return;
        }
        self.intent = true;
        self.coasting = false;
        self.starting = false;
        if !self.running {
            // Starting from rest; a coasting record is pulled up to speed by the motor instead.
            self.platter.set_velocity(self.direction() * self.pitch);
        }
        self.running = true;
        if self.pending_seek.is_none() {
            self.target = 1.0;
        }
    }

    fn pause(&mut self) {
        self.intent = false;
        self.preview = None;
        if self.hand.is_some() {
            // The hand keeps the record sounding; the motor is simply off at release.
            return;
        }
        self.coasting = false;
        self.target = 0.0;
        if self.gain <= 0.0 {
            self.running = false;
        }
    }

    fn direction(&self) -> f64 {
        if self.reverse { -1.0 } else { 1.0 }
    }

    /// Lets the record slide to a stop, or picks it up again if it already does.
    fn slide(&mut self, slide: Slide) {
        if self.hand.is_some() {
            // The hand decides how the record moves; the motor is off when it lets go.
            self.pause();
        } else if self.intent {
            self.intent = false;
            self.preview = None;
            self.coasting = true;
            self.slide = slide;
        } else if self.coasting {
            self.play();
        }
    }

    fn brake(&mut self) {
        let by = self.platter.velocity().abs() / self.motor.brake;
        self.slide(Slide::Brake(by));
    }

    fn set_motor(&mut self, start: f64, brake: f64, sample_rate: u32) {
        if start.is_finite() && brake.is_finite() {
            let rate = f64::from(sample_rate);
            self.motor = Motor {
                start: start.clamp(0.0, MOTOR_LIMIT_S) * rate,
                brake: brake.clamp(0.05, MOTOR_LIMIT_S) * rate,
            };
        }
    }

    fn spinback(&mut self, sample_rate: u32) {
        self.slide(Slide::Thrown((THROW_S * f64::from(sample_rate)) as u32));
    }

    fn set_reverse(&mut self, on: bool) {
        self.reverse = on && self.track.is_some();
    }

    fn seek(&mut self, frame: f64) {
        let frame = frame.max(0.0);
        self.moved = true;
        self.rise = 1.0 / RAMP_FRAMES;
        self.lapped = false;
        let old = self.looped();
        // A roll has nowhere to carry on from any more.
        if self.roll.take().is_some() || old.is_some_and(|l| !l.contains(frame)) {
            self.looping = false;
            if old.is_some_and(|l| !l.is_clear_at(self.position)) {
                self.tail = Some(Tail {
                    looped: old,
                    offset: 0.0,
                    left: SEAM,
                });
            }
        }
        if self.hand.is_some() {
            self.position = frame;
            self.hand = Some(frame);
            if self.stroke.is_some() {
                // The keys scratch from here on.
                self.stroke = Some(Stroke::resting(frame));
            }
            self.platter.set_velocity(0.0);
        } else if self.running && self.gain > 0.0 {
            self.pending_seek = Some(frame);
            self.target = 0.0;
        } else {
            self.position = frame;
            self.pending_seek = None;
        }
    }

    fn set_cue(&mut self, frame: f64) {
        if frame.is_finite() {
            self.cue = frame.max(0.0);
        }
    }

    /// The nearest beat, or the same place without a beat grid.
    fn snapped(&self, frame: f64) -> f64 {
        let Some(track) = self.track.as_deref() else {
            return frame;
        };
        let Some(grid) = track.beats() else {
            return frame;
        };
        let beat = grid.frame(grid.beat(frame).at.round());
        if (0.0..track.frames_estimate() as f64).contains(&beat) {
            beat
        } else {
            frame
        }
    }

    /// Where to land near `frame` so that the beat goes on as if nothing had happened.
    fn in_time(&self, frame: f64) -> f64 {
        let Some(grid) = self.track.as_deref().and_then(TrackBuffer::beats) else {
            return frame;
        };
        let target = grid.beat(frame);
        let beats = grid.beat(self.position).at - target.at;
        let to = frame + (beats - beats.round()) * target.length;
        if to < 0.0 { to + target.length } else { to }
    }

    fn cue(&mut self, snap: bool, lock: &mut KeyLock) {
        if self.track.is_none() {
            return;
        }
        let here = self.pending_seek.unwrap_or(self.position);
        let spot = if snap { self.snapped(here) } else { here };
        if self.hand.is_some() {
            self.cue = spot;
        } else if self.intent {
            self.seek(self.cue);
            self.pause();
        } else if (here - self.cue).abs() < 1.0 {
            self.hot_cue(self.cue, None, false, lock);
        } else {
            // A record that is still sliding stops where the cue was put.
            self.seek(spot);
            self.pause();
            self.cue = spot;
        }
    }

    fn hot_cue(&mut self, frame: f64, end: Option<f64>, snap: bool, lock: &mut KeyLock) {
        let Some(track) = self.track.as_deref() else {
            return;
        };
        if !frame.is_finite() {
            return;
        }
        let frame = frame.max(0.0);
        let total = track.frames_estimate() as f64;
        let looped = end.and_then(|end| Loop::new(frame, end.min(total)));
        let plays = self.intent && self.preview.is_none();
        let sounds = self.running && self.gain > 0.0 && self.hand.is_none();
        if sounds && (looped.is_some() || (snap && plays)) {
            // Cross-fades there, so the beat has no gap.
            if self.pending_seek.take().is_some() {
                self.target = 1.0;
            }
            let to = if snap && plays {
                self.in_time(frame)
            } else {
                frame
            };
            let rolling = self.roll.take().is_some();
            let kept = self.looped().filter(|l| !rolling && l.contains(to));
            let looped = looped.or(kept);
            self.reroute(looped, looped.map_or(to, |l| l.place(to)), lock);
        } else {
            self.seek(frame);
            self.rise = 1.0 / CUE_RISE_FRAMES;
            if looped.is_some() {
                self.last_loop = looped;
                self.looping = true;
            }
        }
        // Under a hand, or on a playing deck, a jump is all there is to do.
        if self.hand.is_none() && !plays {
            self.preview = Some(frame);
            self.start();
        }
    }

    fn cue_end(&mut self) {
        if let Some(back) = self.preview.take() {
            if self.hand.is_none() {
                self.seek(back);
            }
            self.pause();
        }
    }

    /// The loop that repeats now.
    fn looped(&self) -> Option<Loop> {
        self.last_loop.filter(|_| self.looping)
    }

    /// Changes how the track goes on: which loop repeats, and where the playhead is. The old way
    /// fades into the new one, so it can happen at any moment.
    fn reroute(&mut self, looped: Option<Loop>, position: f64, lock: &mut KeyLock) {
        self.moved = true;
        let old = self.looped();
        let here = self.position;
        if looped.is_some() {
            self.last_loop = looped;
        }
        self.looping = looped.is_some();
        self.lapped = false;
        self.position = position;
        let offset = here - position;
        if let Some(target) = self.hand.as_mut() {
            *target -= offset;
        }
        if let Some(stroke) = self.stroke.as_mut() {
            stroke.shift(-offset);
        }
        if !self.running || self.gain <= 0.0 {
            if offset != 0.0 {
                lock.jumped();
            }
            return;
        }
        let clear = |l: Option<Loop>, at: f64| l.is_none_or(|l| l.is_clear_at(at));
        if offset != 0.0 || !clear(old, here) || !clear(looped, here) {
            self.tail = Some(Tail {
                looped: old,
                offset,
                left: SEAM,
            });
        }
        lock.moved(-offset);
        lock.rerouted(|head| offset == 0.0 && clear(old, head) && clear(looped, head));
    }

    fn set_loop(&mut self, start: f64, end: f64, roll: bool, lock: &mut KeyLock) {
        let Some(track) = self.track.as_deref() else {
            return;
        };
        let total = track.frames_estimate() as f64;
        let Some(new) = Loop::new(start.max(0.0), end.min(total)) else {
            return;
        };
        if !roll {
            self.roll = None;
        } else if self.roll.is_none() {
            self.roll = Some(self.position);
        }
        // Backwards, a playhead that has just passed the start goes back in at the end.
        let passed = new.start - self.position;
        let position = if self.reverse && passed > 0.0 && passed <= new.len() {
            self.position + new.len()
        } else {
            new.place(self.position)
        };
        self.reroute(Some(new), position, lock);
    }

    fn end_roll(&mut self, lock: &mut KeyLock) {
        if let Some(position) = self.roll.take() {
            self.reroute(None, position, lock);
        }
    }

    fn exit_loop(&mut self, lock: &mut KeyLock) {
        self.roll = None;
        self.reroute(None, self.position, lock);
    }

    fn reloop(&mut self, lock: &mut KeyLock) {
        let Some(last) = self.last_loop else {
            return;
        };
        self.roll = None;
        let to = if last.contains(self.position) {
            self.position
        } else {
            last.start
        };
        self.reroute(Some(last), to, lock);
    }

    fn jump(&mut self, frames: f64, lock: &mut KeyLock) {
        let Some(track) = self.track.as_deref() else {
            return;
        };
        let to = self.position + frames;
        // There is no beat to keep before the start or after the end of the track.
        if !frames.is_finite() || to < 0.0 || to >= track.frames_estimate() as f64 {
            return;
        }
        let rolling = self.roll.take().is_some();
        let kept = self.looped().filter(|l| !rolling && l.contains(to));
        self.reroute(kept, to, lock);
    }

    /// Moves the playhead by up to a beat to get it in time. `step` leads from one place that is in
    /// time to the next.
    fn align(&mut self, frames: f64, step: f64, lock: &mut KeyLock) {
        let mut to = self.position + frames;
        if let Some(l) = self.looped() {
            if l.contains(self.position) && to < l.start {
                to += l.len();
            }
            to = l.place(to);
        }
        if to < 0.0 {
            to += step;
        }
        if let Some(position) = self.roll.as_mut() {
            *position = (*position + frames).max(0.0);
        }
        self.reroute(self.looped(), to, lock);
        self.moved = false;
    }

    /// Where the playhead is on the beat grid, if the track has one.
    fn beat(&self) -> Option<Beat> {
        let grid = self.track.as_deref()?.beats()?;
        Some(grid.beat(self.position))
    }

    /// The beat for the effects. `None` while there is none to follow, as in a scratch.
    fn fx_beat(&self) -> Option<FxBeat> {
        let beat = self.beat().filter(|&b| self.is_steady(b))?;
        Some(FxBeat {
            at: beat.at,
            length: beat.length / (self.pitch * self.bend * self.steer),
        })
    }

    /// Plays for real, and not only while a cue is held.
    fn plays(&self) -> bool {
        self.intent && self.preview.is_none() && self.track.is_some()
    }

    fn touched(&self) -> bool {
        self.hand.is_some() || self.coasting
    }

    /// The beats of the deck pass evenly, so its phase means something.
    fn is_steady(&self, beat: Beat) -> bool {
        // A loop of half a beat has no beat to follow.
        let whole = self.looped().is_none_or(|l| {
            let beats = l.len() / beat.length;
            beats > 0.5 && (beats - beats.round()).abs() < 0.02
        });
        whole
            && self.plays()
            && self.running
            && self.pending_seek.is_none()
            && self.motion() == Motion::Steady
    }

    /// Takes a playhead that ran out of the loop back into it. `from` is where it was before.
    fn wrap(&mut self, from: f64, lock: &mut KeyLock) {
        let Some(l) = self.looped() else { return };
        if self.stroke.is_some() {
            // It comes back by itself, and until then the track is read as the loop goes.
            return;
        }
        let backwards = self.reverse && self.hand.is_none();
        let offset = if backwards && from >= l.start && self.position < l.start {
            l.len()
        } else {
            l.place(self.position) - self.position
        };
        if offset == 0.0 {
            return;
        }
        self.lapped = true;
        self.position += offset;
        if let Some(target) = self.hand.as_mut() {
            *target += offset;
        }
        if let Some(tail) = self.tail.as_mut() {
            tail.offset -= offset;
        }
        lock.moved(offset);
    }

    fn set_pitch(&mut self, ratio: f64) {
        if ratio.is_finite() {
            self.pitch = ratio.clamp(PITCH_MIN, PITCH_MAX);
        }
    }

    fn set_bend(&mut self, ratio: f64) {
        if ratio.is_finite() {
            self.bend = ratio.clamp(1.0 - BEND_LIMIT, 1.0 + BEND_LIMIT);
        }
    }

    fn grab(&mut self) {
        if self.stroke.take().is_some() {
            // Another hand takes over from the keys.
            self.hand = Some(self.platter.landing_target(self.position));
            return;
        }
        if self.track.is_none() || self.hand.is_some() {
            return;
        }
        if let Some(seek) = self.pending_seek.take() {
            self.position = seek;
            self.platter.set_velocity(0.0);
        }
        if !self.running {
            self.platter.set_velocity(0.0);
        }
        self.hand = Some(self.platter.landing_target(self.position));
        self.coasting = false;
        self.starting = false;
        self.running = true;
        self.target = 1.0;
    }

    fn scratch(&mut self, frames: f64) {
        if let Some(target) = self.hand.as_mut()
            && frames.is_finite()
        {
            *target = (*target + frames).max(0.0);
        }
    }

    fn stroke(&mut self, reach: f64, frames: f64) {
        if !reach.is_finite() || !frames.is_finite() {
            return;
        }
        let mut stroke = match self.stroke {
            Some(stroke) => stroke,
            // Nothing to come back from, or another hand is on the record.
            None if reach == 0.0 || self.hand.is_some() => return,
            None => {
                self.grab();
                if self.hand.is_none() {
                    return;
                }
                Stroke::resting(self.position)
            }
        };
        let to = (stroke.home() + reach).max(0.0);
        let speed = self.platter.velocity();
        stroke.go(self.position, speed, to, reach.abs(), frames);
        if reach == 0.0 {
            let motor = self.direction() * self.pitch * self.bend * self.steer;
            stroke.leave(if self.intent { motor } else { 0.0 });
        }
        self.stroke = Some(stroke);
    }

    fn release(&mut self) {
        self.stroke = None;
        if self.hand.take().is_some() && !self.intent {
            self.coasting = true;
            self.slide = Slide::Free;
        }
    }

    fn drive(&self) -> Drive {
        match self.hand {
            Some(target) => Drive::Hand(target),
            None if self.intent => {
                let speed = self.direction() * self.pitch * self.bend * self.steer;
                if self.starting {
                    let by = speed.abs() / self.motor.start.max(1.0);
                    Drive::Start { speed, by }
                } else {
                    Drive::Motor(speed)
                }
            }
            None if self.coasting => match self.slide {
                Slide::Free => Drive::Coast,
                Slide::Brake(by) => Drive::Brake(by),
                Slide::Thrown(_) => Drive::Motor(-SPIN_SPEED),
            },
            None => Drive::Hold,
        }
    }

    /// How the record moves, for key lock.
    fn motion(&self) -> Motion {
        match self.drive() {
            // Key lock only knows how to go forwards.
            _ if self.reverse || self.coasting => Motion::Free,
            Drive::Hand(_)
            | Drive::Stroke(_)
            | Drive::Coast
            | Drive::Brake(_)
            | Drive::Start { .. } => Motion::Free,
            Drive::Hold => Motion::Settling,
            Drive::Motor(speed) => {
                if (self.platter.velocity() - speed).abs() < speed * 0.01 {
                    Motion::Steady
                } else {
                    Motion::Settling
                }
            }
        }
    }

    /// Moves the record for up to `path.len()` output frames, noting where each frame plays from
    /// and how loud. Stops early when the playhead jumps or the deck stops. Returns the number of
    /// frames made and where the playhead was after the last one, before any jump.
    fn advance(
        &mut self,
        ready: usize,
        complete: bool,
        rate: f64,
        path: &mut [Step],
    ) -> (usize, f64) {
        let ramp = 1.0 / RAMP_FRAMES;
        let mut made = 0;
        // A loop that is decoded never runs out of track.
        let repeats = self.looped().is_some_and(|l| l.end <= ready as f64);
        for step in path {
            let pos = self.position;
            // Backwards from the end there is track to play.
            let past = pos >= ready as f64 && !(self.reverse && complete);
            if past && !repeats {
                if let Some(seek) = self.pending_seek.take() {
                    // Silent already, so there is no fade to wait for.
                    self.position = seek;
                    self.gain = 0.0;
                    if self.intent {
                        self.target = 1.0;
                    } else {
                        self.running = false;
                    }
                    return (made, pos);
                }
                if self.hand.is_some() {
                    // A hand can push past what is decoded; pin the record there.
                    self.position = (ready as f64 - 1.0).max(0.0);
                    if let Some(target) = self.hand.as_mut() {
                        *target = target.min(self.position);
                    }
                    self.platter.set_velocity(0.0);
                } else if complete {
                    // End of track.
                    self.position = ready as f64;
                    self.intent = false;
                    self.coasting = false;
                    self.running = false;
                    self.gain = 0.0;
                    self.target = 0.0;
                    return (made, self.position);
                }
                // Pinned, or the decoder has not caught up yet: hold position in silence.
                *step = Step {
                    position: self.position,
                    gain: 0.0,
                    speed: 0.0,
                };
                made += 1;
                continue;
            }
            let drive = match self.stroke.as_mut() {
                Some(stroke) if !stroke.is_over() => {
                    let last = if repeats {
                        f64::INFINITY
                    } else {
                        (ready as f64 - 1.0).max(0.0)
                    };
                    let next = stroke.step().clamp(0.0, last);
                    self.hand = Some(next);
                    Drive::Stroke(next)
                }
                _ => self.drive(),
            };
            let speed = self.platter.step(&mut self.position, drive);
            if matches!(drive, Drive::Start { speed: wanted, .. } if wanted == speed) {
                self.starting = false;
            }
            if let Some(position) = self.roll.as_mut() {
                *position = (*position + self.position - pos).max(0.0);
            }
            *step = Step {
                position: pos,
                gain: self.gain * speed_gain(speed),
                speed,
            };
            made += 1;
            if let Some(stroke) = self.stroke.filter(|s| s.is_over() && s.leaves()) {
                self.platter.set_velocity(stroke.end_speed());
                self.release();
            }

            if let Slide::Thrown(left) = self.slide
                && self.coasting
            {
                self.slide = if left > 0 {
                    Slide::Thrown(left - 1)
                } else {
                    Slide::Brake(speed.abs() / (SPIN_S * rate))
                };
            } else if self.coasting && speed.abs() < STOPPED {
                self.coasting = false;
                self.platter.set_velocity(0.0);
                self.target = 0.0;
            }

            if self.reverse && self.hand.is_none() && speed < 0.0 {
                let to = self.position;
                if self.looped().is_some_and(|l| pos >= l.start) {
                    if self.looped().is_some_and(|l| to < l.start) {
                        // Out through the start of the loop; `wrap` takes it back in at the end.
                        return (made, to);
                    }
                } else if self.intent && to < -speed * f64::from(RAMP_FRAMES) {
                    // At the start of the track, with just enough left to fade out.
                    self.reverse = false;
                    self.pause();
                }
            }

            if self.gain < self.target {
                self.gain = (self.gain + self.rise).min(self.target);
            } else if self.gain > self.target {
                self.gain = (self.gain - ramp).max(self.target);
                if self.gain <= 0.0 {
                    let end = self.position;
                    let jump = self.pending_seek.take();
                    if let Some(seek) = jump {
                        self.position = seek;
                        if self.intent || self.coasting {
                            self.target = 1.0;
                        }
                    }
                    if !self.intent && self.hand.is_none() && !self.coasting {
                        self.running = false;
                        self.platter.set_velocity(self.pitch);
                    }
                    if jump.is_some() || !self.running {
                        return (made, end);
                    }
                }
            }
        }
        (made, self.position)
    }

    /// Adds this deck into `out` (interleaved stereo).
    fn render_add(
        &mut self,
        out: &mut [[f32; 2]],
        phones: &mut [[f32; 2]],
        channel: &mut Channel,
        lock: &mut KeyLock,
        stylus: &Stylus,
    ) {
        // Taken out for the block so the deck can move while the track is read.
        let Some(track) = self.track.take() else {
            channel.settle();
            return;
        };
        self.render_track(&track, out, phones, channel, lock, stylus);
        self.track = Some(track);
    }

    fn render_track(
        &mut self,
        track: &TrackBuffer,
        mut out: &mut [[f32; 2]],
        mut phones: &mut [[f32; 2]],
        channel: &mut Channel,
        lock: &mut KeyLock,
        stylus: &Stylus,
    ) {
        let source = Source {
            track,
            ready: track.frames_ready(),
            complete: track.is_complete(),
            looped: self.looped(),
        };
        if !self.running {
            channel.settle();
            lock.idle(source, self.position, self.pitch * self.bend, out.len() / 2);
            return;
        }
        let rate = f64::from(track.sample_rate());
        let mut path = [Step::default(); CHUNK];
        while self.running && !out.is_empty() {
            let from = self.position;
            let room = out.len().min(CHUNK);
            let (made, to) = self.advance(source.ready, source.complete, rate, &mut path[..room]);
            lock.render(
                source,
                from,
                to,
                self.platter.velocity(),
                self.motion(),
                made,
            );
            let tail = self.tail;
            let before = Source {
                looped: tail.and_then(|t| t.looped),
                ..source
            };
            let (now, later) = out.split_at_mut(made);
            let (cued, cued_later) = phones.split_at_mut(made);
            for (i, ((frame, cued), step)) in now.iter_mut().zip(cued).zip(&path).enumerate() {
                let plain = if lock.covers() {
                    [0.0; 2]
                } else {
                    let sound = stylus.read(&source, step.position, step.speed);
                    match tail {
                        Some(tail) if tail.left > i as f64 => {
                            let at = step.position + tail.offset;
                            let old = stylus.read(&before, at, step.speed);
                            mix(sound, old, ((tail.left - i as f64) / SEAM) as f32)
                        }
                        _ => sound,
                    }
                };
                channel.add(frame, cued, lock.blend(i, plain), step.gain);
            }
            out = later;
            phones = cued_later;
            self.tail = tail
                .map(|t| Tail {
                    left: t.left - made as f64,
                    ..t
                })
                .filter(|t| t.left > 0.0);
            self.wrap(from, lock);
        }
    }

    fn snapshot(&self, engine_time_ns: u64, sample_rate: u32) -> DeckSnapshot {
        match self.track.as_deref() {
            None => DeckSnapshot {
                engine_time_ns,
                sample_rate,
                pitch: self.pitch,
                ..DeckSnapshot::default()
            },
            Some(t) => DeckSnapshot {
                track_id: t.id(),
                playing: self.intent,
                position: self.pending_seek.unwrap_or(self.position),
                rate: if self.running && self.pending_seek.is_none() {
                    self.platter.velocity()
                } else {
                    0.0
                },
                frames_ready: t.frames_ready() as u64,
                frames_total: t.frames_estimate() as u64,
                loading: !t.is_complete(),
                engine_time_ns,
                sample_rate,
                pitch: self.pitch,
                cue: self.cue,
                previewing: self.preview.is_some(),
                loop_start: self.last_loop.map_or(0.0, |l| l.start),
                loop_end: self.last_loop.map_or(0.0, |l| l.end),
                looping: self.looping,
                lapped: self.lapped,
                reverse: self.reverse,
                ..DeckSnapshot::default()
            },
        }
    }
}

/// Catmull-Rom interpolation between frames around `pos`.
#[inline]
pub(crate) fn cubic(track: &TrackBuffer, pos: f64, ready: usize) -> [f32; 2] {
    let base = pos.floor();
    let t = (pos - base) as f32;
    let i = base as isize;
    let p0 = track.frame(i - 1, ready);
    let p1 = track.frame(i, ready);
    let p2 = track.frame(i + 1, ready);
    let p3 = track.frame(i + 2, ready);
    let mut out = [0.0; 2];
    for c in 0..2 {
        let a = -0.5 * p0[c] + 1.5 * p1[c] - 1.5 * p2[c] + 0.5 * p3[c];
        let b = p0[c] - 2.5 * p1[c] + 2.0 * p2[c] - 0.5 * p3[c];
        let d = -0.5 * p0[c] + 0.5 * p2[c];
        out[c] = ((a * t + b) * t + d) * t + p1[c];
    }
    out
}

/// Owned by the audio callback.
#[derive(Debug)]
pub struct Renderer {
    decks: [Deck; MAX_DECKS],
    /// Kept apart from the decks, which are rebuilt on every load: these own large buffers.
    locks: [KeyLock; MAX_DECKS],
    stylus: Stylus,
    mixer: Mixer,
    /// One channel of the current block, on its way through the effects.
    bus: Box<[[f32; 2]]>,
    /// Headphone sound of the current block, for outputs 3 and 4.
    phones: Box<[[f32; 2]]>,
    /// The master output of the current block, for a recording.
    master: Box<[[f32; 2]]>,
    tape: rtrb::Producer<[f32; 2]>,
    taping: bool,
    commands: rtrb::Consumer<EngineCommand>,
    garbage: rtrb::Producer<Arc<TrackBuffer>>,
    shared: Arc<Shared>,
    sample_rate: u32,
    follows: [Follow; MAX_DECKS],
    /// The deck that synced decks follow.
    leader: Option<usize>,
    /// Tracks waiting for room in the garbage queue (normally always empty).
    parked: [Option<Arc<TrackBuffer>>; 4],
}

/// Control-side ends of the queues.
#[derive(Debug)]
pub struct EngineLink {
    pub commands: rtrb::Producer<EngineCommand>,
    pub garbage: rtrb::Consumer<Arc<TrackBuffer>>,
    /// The master output while it is recorded.
    pub tape: rtrb::Consumer<[f32; 2]>,
    pub shared: Arc<Shared>,
}

/// Creates a renderer and its control link. Allocates everything up front.
pub fn create(sample_rate: u32) -> (Renderer, EngineLink) {
    let shared = Arc::new(Shared::new());
    let mixer = Mixer::new(sample_rate);
    shared.mixer.publish(mixer.snapshot());
    let (cmd_tx, cmd_rx) = rtrb::RingBuffer::new(COMMAND_CAPACITY);
    let (gc_tx, gc_rx) = rtrb::RingBuffer::new(GARBAGE_CAPACITY);
    let (tape_tx, tape_rx) = rtrb::RingBuffer::new((sample_rate * TAPE_S) as usize);
    shared
        .counters
        .sample_rate
        .store(sample_rate, Ordering::Relaxed);
    shared
        .counters
        .last_callback_ns
        .store(shared.nanos_since_start(Instant::now()), Ordering::Relaxed);
    let renderer = Renderer {
        decks: std::array::from_fn(|_| Deck::new(sample_rate)),
        locks: std::array::from_fn(|_| KeyLock::new(sample_rate)),
        stylus: Stylus::new(),
        mixer,
        bus: vec![[0.0; 2]; MAX_BLOCK_FRAMES].into(),
        phones: vec![[0.0; 2]; MAX_BLOCK_FRAMES].into(),
        master: vec![[0.0; 2]; MAX_BLOCK_FRAMES].into(),
        tape: tape_tx,
        taping: false,
        commands: cmd_rx,
        garbage: gc_tx,
        shared: shared.clone(),
        sample_rate,
        follows: [Follow::default(); MAX_DECKS],
        leader: None,
        parked: Default::default(),
    };
    let link = EngineLink {
        commands: cmd_tx,
        garbage: gc_rx,
        tape: tape_rx,
        shared,
    };
    (renderer, link)
}

impl Renderer {
    pub fn sample_rate(&self) -> u32 {
        self.sample_rate
    }

    /// Hands a track back for freeing on a normal thread. `apply_commands` only pops a command
    /// when the garbage queue has free slots, so this push cannot fail in practice; if it ever
    /// did, the track is parked in `self.parked` rather than dropped on the audio thread.
    fn retire(&mut self, track: Arc<TrackBuffer>) {
        if let Err(rtrb::PushError::Full(track)) = self.garbage.push(track) {
            if let Some(slot) = self.parked.iter_mut().find(|s| s.is_none()) {
                *slot = Some(track);
            } else {
                // Out of every safe option: leak rather than free on the audio thread.
                std::mem::forget(track);
            }
        }
    }

    fn flush_parked(&mut self) {
        for i in 0..self.parked.len() {
            if self.garbage.slots() == 0 {
                return;
            }
            if let Some(track) = self.parked[i].take() {
                self.retire(track);
            }
        }
    }

    fn has_beat(&self, deck: usize) -> bool {
        self.decks.get(deck).is_some_and(|d| d.beat().is_some())
    }

    fn can_lead(&self, deck: usize) -> bool {
        self.has_beat(deck) && self.decks.get(deck).is_some_and(Deck::plays)
    }

    /// The deck takes its tempo from another one now.
    fn follows(&self, deck: usize) -> bool {
        self.follows.get(deck).is_some_and(|f| f.on)
            && self.leader.is_some_and(|l| l != deck && self.has_beat(l))
            && self.has_beat(deck)
    }

    fn set_sync(&mut self, deck: usize, on: bool) {
        let Some(follow) = self.follows.get_mut(deck) else {
            return;
        };
        *follow = Follow::default();
        follow.on = on;
        // Pressing it asks this deck to follow, so another one has to lead if there is any.
        let others = || (0..MAX_DECKS).filter(|&other| other != deck);
        if on && self.leader.is_none_or(|l| l == deck || !self.can_lead(l)) {
            self.leader = others()
                .find(|&other| self.can_lead(other))
                .or_else(|| others().find(|&other| self.has_beat(other)))
                .or(self.leader);
        }
    }

    /// Sets speed and phase of the synced decks for the next block.
    fn sync(&mut self) {
        // A leader leads for as long as it plays; then the next deck that does takes over, at the
        // tempo it already has.
        if !self.leader.is_some_and(|l| self.can_lead(l)) {
            let next = (0..MAX_DECKS).find(|&deck| self.can_lead(deck));
            self.leader = next.or(self.leader.filter(|&l| self.has_beat(l)));
        }
        let leading = self
            .leader
            .and_then(|l| self.decks.get(l))
            .and_then(|d| Some((d.beat()?, d)))
            .map(|(beat, d)| (beat, d.pitch, d.bend, d.is_steady(beat), d.touched()));
        for deck in 0..MAX_DECKS {
            let following = self.follows(deck);
            let d = &mut self.decks[deck];
            d.steer = 1.0;
            let follow = &mut self.follows[deck];
            let (Some((leader, pitch, bend, leader_steady, leader_touched)), Some(own), true) =
                (leading, d.beat(), following)
            else {
                follow.fresh = true;
                continue;
            };
            let speed = follow.speed(own, leader, pitch);
            d.set_pitch(speed);
            if !d.plays() {
                follow.fresh = true;
                continue;
            }
            d.steer = bend;
            follow.fresh |= std::mem::take(&mut d.moved);
            follow.by_hand |= d.touched() || leader_touched || d.bend != 1.0;
            let reachable = (PITCH_MIN..=PITCH_MAX).contains(&speed);
            if d.bend != 1.0 || !reachable || !leader_steady || !d.is_steady(own) {
                continue;
            }
            match follow.correct(own, leader, f64::from(self.sample_rate)) {
                Correction::Steer(by) => d.steer = bend * by,
                Correction::Jump(frames) => {
                    d.align(frames, follow.step(own), &mut self.locks[deck]);
                }
            }
        }
    }

    fn apply_commands(&mut self) {
        self.flush_parked();
        loop {
            // Every command may retire at most one track; only proceed when there is room.
            if self.garbage.slots() < 2 {
                return;
            }
            let Ok(command) = self.commands.pop() else {
                return;
            };
            match command {
                EngineCommand::Load { deck, track } => {
                    let rate = self.sample_rate;
                    let Some(d) = self.decks.get_mut(deck) else {
                        self.retire(track);
                        continue;
                    };
                    let old = d.track.replace(track);
                    self.locks[deck].jumped();
                    *d = Deck {
                        track: d.track.take(),
                        pitch: d.pitch,
                        motor: d.motor,
                        ..Deck::new(rate)
                    };
                    if let Some(old) = old {
                        self.retire(old);
                    }
                }
                EngineCommand::Unload { deck } => {
                    let rate = self.sample_rate;
                    if let Some(d) = self.decks.get_mut(deck) {
                        let old = d.track.take();
                        *d = Deck {
                            pitch: d.pitch,
                            motor: d.motor,
                            ..Deck::new(rate)
                        };
                        if let Some(old) = old {
                            self.retire(old);
                        }
                    }
                }
                EngineCommand::Play { deck } => {
                    if let Some(d) = self.decks.get_mut(deck) {
                        d.play();
                    }
                }
                EngineCommand::Pause { deck } => {
                    if let Some(d) = self.decks.get_mut(deck) {
                        d.pause();
                    }
                }
                EngineCommand::Seek { deck, frame } => {
                    if let Some(d) = self.decks.get_mut(deck) {
                        d.seek(frame);
                    }
                }
                EngineCommand::Cue { deck, snap } => {
                    if let (Some(d), Some(lock)) =
                        (self.decks.get_mut(deck), self.locks.get_mut(deck))
                    {
                        d.cue(snap, lock);
                    }
                }
                EngineCommand::HotCue {
                    deck,
                    frame,
                    end,
                    snap,
                } => {
                    if let (Some(d), Some(lock)) =
                        (self.decks.get_mut(deck), self.locks.get_mut(deck))
                    {
                        d.hot_cue(frame, end, snap, lock);
                    }
                }
                EngineCommand::CueEnd { deck } => {
                    if let Some(d) = self.decks.get_mut(deck) {
                        d.cue_end();
                    }
                }
                EngineCommand::SetLoop { deck, start, end } => {
                    if let (Some(d), Some(lock)) =
                        (self.decks.get_mut(deck), self.locks.get_mut(deck))
                    {
                        d.set_loop(start, end, false, lock);
                    }
                }
                EngineCommand::Roll { deck, start, end } => {
                    if let (Some(d), Some(lock)) =
                        (self.decks.get_mut(deck), self.locks.get_mut(deck))
                    {
                        d.set_loop(start, end, true, lock);
                    }
                }
                EngineCommand::EndRoll { deck } => {
                    if let (Some(d), Some(lock)) =
                        (self.decks.get_mut(deck), self.locks.get_mut(deck))
                    {
                        d.end_roll(lock);
                    }
                }
                EngineCommand::ExitLoop { deck } => {
                    if let (Some(d), Some(lock)) =
                        (self.decks.get_mut(deck), self.locks.get_mut(deck))
                    {
                        d.exit_loop(lock);
                    }
                }
                EngineCommand::Reloop { deck } => {
                    if let (Some(d), Some(lock)) =
                        (self.decks.get_mut(deck), self.locks.get_mut(deck))
                    {
                        d.reloop(lock);
                    }
                }
                EngineCommand::Jump { deck, frames } => {
                    if let (Some(d), Some(lock)) =
                        (self.decks.get_mut(deck), self.locks.get_mut(deck))
                    {
                        d.jump(frames, lock);
                    }
                }
                EngineCommand::SetCue { deck, frame } => {
                    if let Some(d) = self.decks.get_mut(deck) {
                        d.set_cue(frame);
                    }
                }
                EngineCommand::SetPitch { deck, ratio } => {
                    let following = self.follows(deck);
                    if let Some(d) = self.decks.get_mut(deck) {
                        d.set_pitch(ratio);
                        if following {
                            self.follows[deck].on = false;
                        }
                    }
                }
                EngineCommand::Sync { deck, on } => self.set_sync(deck, on),
                EngineCommand::Reverse { deck, on } => {
                    if let Some(d) = self.decks.get_mut(deck) {
                        d.set_reverse(on);
                    }
                }
                EngineCommand::Brake { deck } => {
                    if let Some(d) = self.decks.get_mut(deck) {
                        d.brake();
                    }
                }
                EngineCommand::Motor { start, brake } => {
                    for d in &mut self.decks {
                        d.set_motor(start, brake, self.sample_rate);
                    }
                }
                EngineCommand::Spinback { deck } => {
                    if let Some(d) = self.decks.get_mut(deck) {
                        d.spinback(self.sample_rate);
                    }
                }
                EngineCommand::Bend { deck, ratio } => {
                    if let Some(d) = self.decks.get_mut(deck) {
                        d.set_bend(ratio);
                    }
                }
                EngineCommand::KeyLock { deck, on } => {
                    if let Some(lock) = self.locks.get_mut(deck) {
                        lock.set_locked(on);
                    }
                }
                EngineCommand::KeyShift { deck, semitones } => {
                    if let Some(lock) = self.locks.get_mut(deck) {
                        lock.set_semitones(semitones);
                    }
                }
                EngineCommand::ScratchGrab { deck } => {
                    if let Some(d) = self.decks.get_mut(deck) {
                        d.grab();
                    }
                }
                EngineCommand::ScratchMove { deck, frames } => {
                    if let Some(d) = self.decks.get_mut(deck) {
                        d.scratch(frames);
                    }
                }
                EngineCommand::ScratchStroke {
                    deck,
                    reach,
                    frames,
                } => {
                    if let Some(d) = self.decks.get_mut(deck) {
                        d.stroke(reach, frames);
                    }
                }
                EngineCommand::ScratchRelease { deck } => {
                    if let Some(d) = self.decks.get_mut(deck) {
                        d.release();
                    }
                }
                EngineCommand::Mixer(change) => self.mixer.apply(change),
                EngineCommand::Record { on } => {
                    if on {
                        self.shared.tape.missed.store(0, Ordering::Relaxed);
                    }
                    self.taping = on;
                    // Released, so that whoever sees it off also finds all there is on the tape.
                    self.shared.tape.on.store(on, Ordering::Release);
                }
                EngineCommand::ResetCounters => self.shared.counters.reset(),
            }
        }
    }

    /// What outputs 3 and 4 play during the block [`process`](Self::process) just rendered.
    pub fn phones(&self, frames: usize) -> &[[f32; 2]] {
        &self.phones[..frames.min(self.phones.len())]
    }

    /// Renders interleaved stereo into `out` (length = frames * 2, at most
    /// [`MAX_BLOCK_FRAMES`] frames). `heard_at_ns` is when the first frame reaches the speakers,
    /// in nanoseconds since engine start; it timestamps the published deck states.
    pub fn process(&mut self, out: &mut [f32], heard_at_ns: u64) {
        self.apply_commands();
        self.sync();
        out.fill(0.0);
        let out = &mut out.as_chunks_mut::<2>().0;
        let frames = out.len().min(self.phones.len());
        let out = &mut out[..frames];
        let phones = &mut self.phones[..frames];
        phones.fill([0.0; 2]);
        self.mixer.decay_peaks(frames, self.sample_rate);
        for ((deck, channel), lock) in self
            .decks
            .iter_mut()
            .zip(&mut self.mixer.channels)
            .zip(&mut self.locks)
        {
            let bus = &mut self.bus[..frames];
            bus.fill([0.0; 2]);
            let beat = deck.fx_beat();
            deck.render_add(bus, phones, channel, lock, &self.stylus);
            channel.effects(bus, beat);
            for (out, bus) in out.iter_mut().zip(bus) {
                out[0] += bus[0];
                out[1] += bus[1];
            }
        }
        let master = &mut self.master[..frames];
        self.mixer.finish(out, phones, master);
        if self.taping {
            tape(master, &mut self.tape, &self.shared.tape);
        }
        self.shared.mixer.publish(self.mixer.snapshot());
        // The limiter holds audio back a little, so everything is heard that much later.
        let ahead = (frames + self.mixer.latency_frames()) as u64;
        let block_ns = ahead * 1_000_000_000 / u64::from(self.sample_rate.max(1));
        let led = (0..MAX_DECKS).any(|deck| self.follows(deck));
        for (n, ((deck, state), lock)) in self
            .decks
            .iter()
            .zip(&self.shared.decks)
            .zip(&self.locks)
            .enumerate()
        {
            // Positions are published as of the end of this block.
            state.publish(&DeckSnapshot {
                key_lock: lock.locked(),
                key_shift: lock.semitones(),
                sync: self.follows.get(n).is_some_and(|f| f.on),
                following: self.follows(n),
                leading: led && self.leader == Some(n),
                ..deck.snapshot(heard_at_ns + block_ns, self.sample_rate)
            });
        }
    }
}

/// Puts a block on the tape. What has no room is left out and counted.
fn tape(block: &[[f32; 2]], tape: &mut rtrb::Producer<[f32; 2]>, state: &TapeState) {
    let fits = tape.slots().min(block.len());
    let (now, missed) = block.split_at(fits);
    if let Ok(chunk) = tape.write_chunk_uninit(fits) {
        chunk.fill_from_iter(now.iter().copied());
    }
    if !missed.is_empty() {
        state
            .missed
            .fetch_add(missed.len() as u64, Ordering::Relaxed);
    }
}

/// Measures each callback against its real-time deadline.
#[derive(Debug, Default)]
pub struct CallbackTimer {
    last_start: Option<Instant>,
    last_period_ns: u64,
}

impl CallbackTimer {
    /// Call at the end of each callback with its start time and frame count.
    #[inline]
    pub fn record(&mut self, counters: &EngineCounters, start: Instant, frames: usize, rate: u32) {
        let r = Ordering::Relaxed;
        let period_ns = (frames as u64 * 1_000_000_000) / u64::from(rate.max(1));
        let busy_ns = u64::try_from(start.elapsed().as_nanos()).unwrap_or(u64::MAX);
        counters.callbacks.fetch_add(1, r);
        counters
            .last_buffer_frames
            .store(u32::try_from(frames).unwrap_or(u32::MAX), r);
        if period_ns > 0 {
            let load = busy_ns as f32 / period_ns as f32;
            if busy_ns > period_ns {
                counters.overruns.fetch_add(1, r);
            }
            let peak = f32::from_bits(counters.peak_load.load(r));
            if load > peak {
                counters.peak_load.store(load.to_bits(), r);
            }
            let avg = f32::from_bits(counters.average_load.load(r));
            counters
                .average_load
                .store((avg * 0.99 + load * 0.01).to_bits(), r);
        }
        if let Some(prev) = self.last_start {
            let gap =
                u64::try_from(start.saturating_duration_since(prev).as_nanos()).unwrap_or(u64::MAX);
            counters.worst_gap_ns.fetch_max(gap, r);
            // Allow 50 % jitter plus 2 ms of scheduler slack before calling it late.
            if self.last_period_ns > 0 && gap > self.last_period_ns * 3 / 2 + 2_000_000 {
                counters.late_callbacks.fetch_add(1, r);
            }
        }
        self.last_start = Some(start);
        self.last_period_ns = period_ns;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::track::TrackWriter;
    use lumindeck_dsp::fx::FxKind;

    const RATE: u32 = 48_000;

    fn constant_track(frames: usize, value: f32) -> Arc<TrackBuffer> {
        let buffer = Arc::new(TrackBuffer::new(RATE, frames));
        let mut w = TrackWriter::new(buffer.clone());
        w.push_interleaved(&vec![value; frames * 2]);
        w.finish();
        buffer
    }

    fn render(r: &mut Renderer, frames: usize) -> Vec<f32> {
        let mut out = vec![0.0; frames * 2];
        for block in out.chunks_mut(MAX_BLOCK_FRAMES * 2) {
            r.process(block, 0);
        }
        out
    }

    /// A deck at 120 BPM with a click every `spacing` frames and an effect on it.
    fn clicks(spacing: usize, kind: FxKind, beats: f32) -> (Renderer, EngineLink) {
        let (mut r, mut link) = create(RATE);
        let track = Arc::new(TrackBuffer::new(RATE, RATE as usize * 20));
        let mut writer = TrackWriter::new(track.clone());
        let sound: Vec<f32> = (0..RATE as usize * 40)
            .map(|i| if (i / 2) % spacing < 64 { 0.5 } else { 0.0 })
            .collect();
        writer.push_interleaved(&sound);
        writer.finish();
        track.set_beats(&(0..40).map(|b| f64::from(b) * 0.5).collect::<Vec<_>>());
        for command in [
            EngineCommand::Load { deck: 0, track },
            EngineCommand::Mixer(MixerControl::FxKind { unit: 0, kind }),
            EngineCommand::Mixer(MixerControl::FxBeats { unit: 0, beats }),
            EngineCommand::Mixer(MixerControl::FxAmount {
                unit: 0,
                amount: 1.0,
            }),
            EngineCommand::Mixer(MixerControl::FxOn { unit: 0, on: true }),
            EngineCommand::Play { deck: 0 },
        ] {
            link.commands.push(command).unwrap();
        }
        render(&mut r, RATE as usize * 2);
        (r, link)
    }

    /// Where sound starts in the left channel.
    fn starts(out: &[f32]) -> Vec<usize> {
        let left: Vec<f32> = out.iter().step_by(2).map(|s| s.abs()).collect();
        (2000..left.len())
            .filter(|&i| left[i] > 0.02 && left[i - 2000..i].iter().all(|&s| s <= 0.02))
            .collect()
    }

    #[test]
    fn an_echo_keeps_to_the_beat_of_its_deck_and_rings_on_after_a_cut() {
        let (mut r, mut link) = clicks(24_000, FxKind::Echo, 0.5);
        // Faster now: a beat is 20,000 frames.
        link.commands
            .push(EngineCommand::SetPitch {
                deck: 0,
                ratio: 1.2,
            })
            .unwrap();
        render(&mut r, RATE as usize * 3);
        let found = starts(&render(&mut r, RATE as usize * 2));
        assert!(found.len() >= 8, "{found:?}");
        for pair in found.windows(2) {
            assert!((pair[1] - pair[0]).abs_diff(10_000) < 60, "{found:?}");
        }
        link.commands
            .push(EngineCommand::Mixer(MixerControl::Fader {
                deck: 0,
                level: 0.0,
            }))
            .unwrap();
        let found = starts(&render(&mut r, RATE as usize));
        assert!(found.len() >= 3, "it rings on: {found:?}");
        // Taken off the deck it ends, and then the deck is silent.
        link.commands
            .push(EngineCommand::Mixer(MixerControl::FxDeck {
                unit: 0,
                deck: 0,
                on: false,
            }))
            .unwrap();
        render(&mut r, RATE as usize * 60);
        assert!(render(&mut r, 4096).iter().all(|&s| s == 0.0));
    }

    #[test]
    fn a_gate_opens_on_the_beat_of_the_track() {
        let (mut r, _link) = clicks(12_000, FxKind::Gate, 1.0);
        // Every other click is between two beats, where it is closed.
        let found = starts(&render(&mut r, RATE as usize * 2));
        assert!(found.len() >= 3, "{found:?}");
        for pair in found.windows(2) {
            assert_eq!(pair[1] - pair[0], 24_000, "{found:?}");
        }
    }

    #[test]
    fn the_tape_has_the_master_also_when_the_headphones_share_the_output() {
        let (mut r, mut link) = create(RATE);
        for command in [
            EngineCommand::Load {
                deck: 0,
                track: constant_track(RATE as usize * 8, 0.25),
            },
            EngineCommand::Play { deck: 0 },
            EngineCommand::Mixer(MixerControl::PhonesOutput {
                output: crate::mixer::PhonesOutput::Split,
            }),
        ] {
            link.commands.push(command).unwrap();
        }
        render(&mut r, RATE as usize);
        assert_eq!(link.tape.slots(), 0, "nothing without being asked");
        link.commands
            .push(EngineCommand::Record { on: true })
            .unwrap();
        let out = render(&mut r, 512);
        assert!(out[1].abs() < 0.001, "the right side is the headphones");
        assert_eq!(link.tape.slots(), 512);
        while let Ok([left, right]) = link.tape.pop() {
            assert!(left > 0.1 && left == right, "{left} {right}");
        }
        // Nobody empties it: it fills up, and the rest is counted.
        let frames = (TAPE_S * RATE) as usize + 1000;
        render(&mut r, frames);
        assert_eq!(link.tape.slots(), (TAPE_S * RATE) as usize);
        assert_eq!(link.shared.tape.missed.load(Ordering::Relaxed), 1000);
        link.commands
            .push(EngineCommand::Record { on: false })
            .unwrap();
        while link.tape.pop().is_ok() {}
        render(&mut r, 512);
        assert_eq!(link.tape.slots(), 0);
        assert!(!link.shared.tape.on.load(Ordering::Relaxed));
    }

    #[test]
    fn empty_engine_outputs_silence() {
        let (mut r, _link) = create(RATE);
        assert!(render(&mut r, 512).iter().all(|&s| s == 0.0));
    }

    #[test]
    fn play_fades_in_then_runs_at_unity_and_advances() {
        let (mut r, mut link) = create(RATE);
        link.commands
            .push(EngineCommand::Mixer(MixerControl::Assignment {
                deck: 0,
                side: crate::mixer::Side::Thru,
            }))
            .unwrap();
        link.commands
            .push(EngineCommand::Load {
                deck: 0,
                track: constant_track(48_000, 0.5),
            })
            .unwrap();
        link.commands.push(EngineCommand::Play { deck: 0 }).unwrap();
        let out = render(&mut r, 1024);
        assert!(out[0] < 0.01, "first sample should be faded: {}", out[0]);
        // After the ramp, the look-ahead and the EQ settling, the signal is at full level.
        assert!((out[2 * 1000] - 0.5).abs() < 1e-6);
        let s = link.shared.decks[0].snapshot();
        assert!(s.playing);
        assert_eq!(s.position, 1024.0);
        assert_eq!(s.rate, 1.0);
        assert_eq!(s.frames_total, 48_000);
    }

    #[test]
    fn mixer_routes_playing_decks_and_smooths_crossfader_moves() {
        use crate::mixer::Side;

        let (mut r, mut link) = create(RATE);
        for (deck, sample) in [(0, 0.2), (1, -0.35)] {
            link.commands
                .push(EngineCommand::Load {
                    deck,
                    track: constant_track(9600, sample),
                })
                .unwrap();
            link.commands.push(EngineCommand::Play { deck }).unwrap();
        }
        let mut change = |change| link.commands.push(EngineCommand::Mixer(change)).unwrap();
        change(MixerControl::Crossfader { position: -1.0 });
        let out = render(&mut r, 2048);
        assert!((out[4094] - 0.2).abs() < 1e-6);
        // A second block, so the meters show the level and not the start-up transient.
        for _ in 0..4 {
            render(&mut r, 256);
        }
        let state = link.shared.mixer.snapshot();
        assert!((state.channels[1].peak - 0.35).abs() < 0.01);
        assert!((state.master_peak - 0.2).abs() < 0.01);

        change(MixerControl::Crossfader { position: 1.0 });
        let out = render(&mut r, 512);
        assert!((out[0] - 0.2).abs() < 1e-6);
        assert!((out[1022] + 0.35).abs() < 1e-6);
        assert!(out.windows(2).all(|pair| (pair[0] - pair[1]).abs() < 0.02));

        change(MixerControl::Assignment {
            deck: 0,
            side: Side::Thru,
        });
        change(MixerControl::Fader {
            deck: 1,
            level: 0.0,
        });
        change(MixerControl::Trim { deck: 0, db: 6.0 });
        change(MixerControl::Master { db: -6.0 });
        let out = render(&mut r, 512);
        assert!((out[1022] - 0.2).abs() < 1e-6);
        assert!(link.shared.decks[0].snapshot().playing);
        assert!(link.shared.decks[1].snapshot().playing);
    }

    fn play_constant(value: f32) -> (Renderer, EngineLink) {
        let (r, mut link) = create(RATE);
        push(
            &mut link,
            EngineCommand::Load {
                deck: 0,
                track: constant_track(480_000, value),
            },
        );
        push(&mut link, EngineCommand::Play { deck: 0 });
        let thru = MixerControl::Assignment {
            deck: 0,
            side: crate::mixer::Side::Thru,
        };
        push(&mut link, EngineCommand::Mixer(thru));
        (r, link)
    }

    #[test]
    fn eq_kill_and_filter_shape_a_channel_and_report_back() {
        use crate::mixer::{Band, Bands};

        // A constant signal is all low band.
        let (mut r, mut link) = play_constant(0.4);
        let mut last = |link: &mut EngineLink, change| {
            push(link, EngineCommand::Mixer(change));
            render(&mut r, 9600)[19_198]
        };
        let (deck, band) = (0, Band::Low);
        let boosted = last(
            &mut link,
            MixerControl::Eq {
                deck,
                band,
                db: 6.0,
            },
        );
        assert!((boosted - 0.4 * 1.995_262).abs() < 1e-4, "{boosted}");
        let killed = last(
            &mut link,
            MixerControl::Kill {
                deck,
                band,
                on: true,
            },
        );
        assert!(killed.abs() < 1e-6, "{killed}");
        let state = link.shared.mixer.snapshot().channels[0];
        assert_eq!(
            state.eq_db,
            Bands {
                low: 6.0,
                mid: 0.0,
                high: 0.0
            }
        );
        assert_eq!(
            state.kills,
            Bands {
                low: true,
                mid: false,
                high: false
            }
        );

        last(
            &mut link,
            MixerControl::Kill {
                deck,
                band,
                on: false,
            },
        );
        let off = last(
            &mut link,
            MixerControl::Eq {
                deck,
                band,
                db: -99.0,
            },
        );
        assert!(off.abs() < 1e-6, "the bottom stop is fully off: {off}");
        last(
            &mut link,
            MixerControl::Eq {
                deck,
                band,
                db: 0.0,
            },
        );
        let position = 0.5;
        let filtered = last(&mut link, MixerControl::Filter { deck, position });
        assert!(filtered.abs() < 1e-4, "{filtered}");
        last(
            &mut link,
            MixerControl::Filter {
                deck,
                position: f32::NAN,
            },
        );
        let state = link.shared.mixer.snapshot().channels[0];
        assert_eq!(state.filter, 0.5, "a bad value is ignored");
    }

    #[test]
    fn the_limiter_holds_the_master_below_full_scale_and_reports_it() {
        let (mut r, mut link) = play_constant(0.9);
        render(&mut r, 9600);
        assert_eq!(link.shared.mixer.snapshot().limiter_db, 0.0);
        push(
            &mut link,
            EngineCommand::Mixer(MixerControl::Trim { deck: 0, db: 12.0 }),
        );
        let out = render(&mut r, 9600);
        let peak = out.iter().fold(0.0_f32, |peak, s| peak.max(s.abs()));
        assert!((peak - 0.944).abs() < 1e-3, "{peak}");
        let state = link.shared.mixer.snapshot();
        assert!(
            (state.limiter_db - 11.58).abs() < 0.1,
            "{}",
            state.limiter_db
        );
        assert!(state.master_peak <= 0.9441);
    }

    #[test]
    fn published_times_include_the_limiter_delay() {
        let (mut r, link) = create(RATE);
        render(&mut r, 480);
        let at = link.shared.decks[0].snapshot().engine_time_ns;
        assert_eq!(at, (480 + 71) * 1_000_000_000 / 48_000);
    }

    fn push(link: &mut EngineLink, command: EngineCommand) {
        link.commands.push(command).unwrap();
    }

    #[test]
    fn a_bend_nudges_the_deck_and_returns_to_the_exact_pitch() {
        let (mut r, mut link) = create(RATE);
        push(
            &mut link,
            EngineCommand::Load {
                deck: 0,
                track: constant_track(192_000, 0.1),
            },
        );
        push(
            &mut link,
            EngineCommand::SetPitch {
                deck: 0,
                ratio: 1.02,
            },
        );
        push(&mut link, EngineCommand::Play { deck: 0 });
        render(&mut r, 4800);
        push(
            &mut link,
            EngineCommand::Bend {
                deck: 0,
                ratio: 1.04,
            },
        );
        render(&mut r, 48_000);
        let bent = link.shared.decks[0].snapshot();
        assert!((bent.rate - 1.02 * 1.04).abs() < 1e-6);
        assert!((bent.pitch - 1.02).abs() < 1e-9, "the fader has not moved");
        push(
            &mut link,
            EngineCommand::Bend {
                deck: 0,
                ratio: 1.0,
            },
        );
        render(&mut r, 48_000);
        let s = link.shared.decks[0].snapshot();
        assert!((s.rate - 1.02).abs() < 1e-6);
        // One second at four percent moves the track about 40 ms against where it would be.
        let unbent = 4800.0 * 1.02 + 96_000.0 * 1.02;
        let moved_ms = (s.position - unbent) / f64::from(RATE) * 1000.0;
        assert!((moved_ms - 40.8).abs() < 0.5, "{moved_ms}");
    }

    #[test]
    fn pitch_changes_playback_speed_and_survives_a_new_load() {
        let (mut r, mut link) = create(RATE);
        push(
            &mut link,
            EngineCommand::SetPitch {
                deck: 0,
                ratio: 1.08,
            },
        );
        push(
            &mut link,
            EngineCommand::Load {
                deck: 0,
                track: constant_track(96_000, 0.1),
            },
        );
        push(&mut link, EngineCommand::Play { deck: 0 });
        render(&mut r, 4800);
        let s = link.shared.decks[0].snapshot();
        assert!((s.position - 4800.0 * 1.08).abs() < 1e-6);
        assert!((s.rate - 1.08).abs() < 1e-9);
        assert!((s.pitch - 1.08).abs() < 1e-9, "the UI can read pitch back");
        // Out of range ratios are clamped.
        push(
            &mut link,
            EngineCommand::SetPitch {
                deck: 0,
                ratio: 9.0,
            },
        );
        // Half a second: enough to reach full speed without running off the end of the track.
        render(&mut r, 24_000);
        assert!((link.shared.decks[0].snapshot().rate - PITCH_MAX).abs() < 1e-9);
    }

    #[test]
    fn grab_stops_the_record_strokes_move_it_and_release_plays_again() {
        let (mut r, mut link) = create(RATE);
        push(
            &mut link,
            EngineCommand::Load {
                deck: 0,
                track: constant_track(480_000, 0.3),
            },
        );
        push(&mut link, EngineCommand::Play { deck: 0 });
        render(&mut r, 48_000);
        push(&mut link, EngineCommand::ScratchGrab { deck: 0 });
        render(&mut r, 4800);
        let held = link.shared.decks[0].snapshot();
        assert!(held.playing, "grabbing keeps the play intent");
        assert!(
            held.rate.abs() < 1e-3,
            "a held record is stopped: {}",
            held.rate
        );
        let out = render(&mut r, 256);
        assert!(
            out.iter().all(|s| s.abs() < 0.02),
            "a held record is silent"
        );

        // A quick back stroke of 0.2 s of audio.
        for _ in 0..10 {
            push(
                &mut link,
                EngineCommand::ScratchMove {
                    deck: 0,
                    frames: -960.0,
                },
            );
            render(&mut r, 96);
        }
        render(&mut r, 2400);
        let back = link.shared.decks[0].snapshot();
        assert!(
            (back.position - (held.position - 9600.0)).abs() < 2.0,
            "held {} back {}",
            held.position,
            back.position
        );

        push(&mut link, EngineCommand::ScratchRelease { deck: 0 });
        render(&mut r, 4800);
        let s = link.shared.decks[0].snapshot();
        assert!(
            (s.rate - 1.0).abs() < 1e-3,
            "release returns to play speed: {}",
            s.rate
        );
        assert!(s.playing);
    }

    const REACH: f64 = 12_000.0;
    const STROKE: f64 = 6_000.0;

    fn stroke(link: &mut EngineLink, reach: f64) {
        push(
            link,
            EngineCommand::ScratchStroke {
                deck: 0,
                reach,
                frames: STROKE,
            },
        );
    }

    #[test]
    fn a_key_stroke_goes_out_and_comes_back_into_the_music() {
        for way in [-1.0, 1.0] {
            let (mut r, mut link) = create(RATE);
            let track = constant_track(480_000, 0.3);
            push(&mut link, EngineCommand::Load { deck: 0, track });
            push(&mut link, EngineCommand::Play { deck: 0 });
            render(&mut r, 96_000);
            let home = link.shared.decks[0].snapshot().position;
            stroke(&mut link, way * REACH);
            render(&mut r, 3_000);
            let s = link.shared.decks[0].snapshot();
            assert!(s.rate * way > 2.5, "as strong either way: {}", s.rate);
            assert!(s.playing, "the deck still means to play");
            render(&mut r, 9_000);
            let s = link.shared.decks[0].snapshot();
            assert!((s.position - home - way * REACH).abs() < 1.0);
            assert!(s.rate.abs() < 1e-3, "held at the end: {}", s.rate);
            stroke(&mut link, 0.0);
            render(&mut r, 6_000);
            let s = link.shared.decks[0].snapshot();
            assert!((s.position - home).abs() < 2.0, "{} {home}", s.position);
            render(&mut r, 4_800);
            let s = link.shared.decks[0].snapshot();
            assert!((s.rate - 1.0).abs() < 1e-3, "plays on: {}", s.rate);
        }
    }

    #[test]
    fn uneven_key_strokes_do_not_drift() {
        let (mut r, mut link) = create(RATE);
        let track = constant_track(480_000, 0.3);
        push(&mut link, EngineCommand::Load { deck: 0, track });
        push(
            &mut link,
            EngineCommand::Seek {
                deck: 0,
                frame: 96_000.0,
            },
        );
        for (reach, frames) in [(-1.0, 7_200), (1.0, 4_000), (-1.0, 2_100), (0.0, 900)] {
            stroke(&mut link, reach * REACH);
            render(&mut r, frames);
        }
        stroke(&mut link, -REACH);
        render(&mut r, 1_000);
        stroke(&mut link, 0.0);
        render(&mut r, 14_400);
        let s = link.shared.decks[0].snapshot();
        assert!((s.position - 96_000.0).abs() < 2.0, "{}", s.position);
        assert!(!s.playing);
        assert_eq!(s.rate, 0.0);
        // Let go already: there is nothing to come back from.
        stroke(&mut link, 0.0);
        render(&mut r, 4_800);
        assert_eq!(link.shared.decks[0].snapshot().position, s.position);
    }

    #[test]
    fn key_strokes_stay_on_the_track_and_give_way_to_the_mouse() {
        let (mut r, mut link) = create(RATE);
        let track = constant_track(48_000, 0.3);
        push(&mut link, EngineCommand::Load { deck: 0, track });
        stroke(&mut link, -REACH);
        render(&mut r, 9_600);
        assert_eq!(link.shared.decks[0].snapshot().position, 0.0);
        stroke(&mut link, 90_000.0);
        let out = render(&mut r, 14_400);
        assert!(out.iter().all(|s| s.abs() <= 0.31));
        let s = link.shared.decks[0].snapshot();
        assert!(s.position <= 48_000.0, "{}", s.position);
        let held = render(&mut r, 512);
        assert!(held.iter().all(|s| *s == 0.0), "silent at the end");

        push(&mut link, EngineCommand::ScratchGrab { deck: 0 });
        stroke(&mut link, 0.0);
        stroke(&mut link, -REACH);
        render(&mut r, 9_600);
        let held = link.shared.decks[0].snapshot();
        assert!(
            (held.position - s.position).abs() < 2.0,
            "the mouse holds it"
        );
        push(&mut link, EngineCommand::ScratchRelease { deck: 0 });
    }

    #[test]
    fn a_key_stroke_out_of_a_loop_comes_back_into_it() {
        let (mut r, mut link) = create(RATE);
        let track = constant_track(480_000, 0.3);
        push(&mut link, EngineCommand::Load { deck: 0, track });
        push(
            &mut link,
            EngineCommand::Seek {
                deck: 0,
                frame: 100_000.0,
            },
        );
        push(
            &mut link,
            EngineCommand::SetLoop {
                deck: 0,
                start: 96_000.0,
                end: 104_000.0,
            },
        );
        stroke(&mut link, REACH);
        render(&mut r, 9_600);
        stroke(&mut link, 0.0);
        render(&mut r, 9_600);
        let s = link.shared.decks[0].snapshot();
        assert!((s.position - 100_000.0).abs() < 2.0, "{}", s.position);
        assert!(s.looping);
    }

    #[test]
    fn a_record_released_on_a_stopped_deck_coasts_to_a_stop() {
        let (mut r, mut link) = create(RATE);
        push(
            &mut link,
            EngineCommand::Load {
                deck: 0,
                track: constant_track(480_000, 0.3),
            },
        );
        push(&mut link, EngineCommand::ScratchGrab { deck: 0 });
        render(&mut r, 64);
        for _ in 0..20 {
            push(
                &mut link,
                EngineCommand::ScratchMove {
                    deck: 0,
                    frames: 480.0,
                },
            );
            render(&mut r, 48);
        }
        assert!(link.shared.decks[0].snapshot().rate > 1.0);
        push(&mut link, EngineCommand::ScratchRelease { deck: 0 });
        render(&mut r, 48_000 * 3);
        let s = link.shared.decks[0].snapshot();
        assert!(!s.playing);
        assert_eq!(s.rate, 0.0);
        let out = render(&mut r, 256);
        assert!(out.iter().all(|s| *s == 0.0), "a stopped deck is silent");
    }

    #[test]
    fn scratching_an_empty_deck_does_nothing() {
        let (mut r, mut link) = create(RATE);
        push(&mut link, EngineCommand::ScratchGrab { deck: 0 });
        push(
            &mut link,
            EngineCommand::ScratchMove {
                deck: 0,
                frames: 1e9,
            },
        );
        push(
            &mut link,
            EngineCommand::ScratchMove {
                deck: 0,
                frames: f64::NAN,
            },
        );
        push(
            &mut link,
            EngineCommand::ScratchStroke {
                deck: 0,
                reach: 12_000.0,
                frames: 6_000.0,
            },
        );
        push(
            &mut link,
            EngineCommand::ScratchStroke {
                deck: 0,
                reach: f64::NAN,
                frames: 6_000.0,
            },
        );
        push(&mut link, EngineCommand::ScratchRelease { deck: 0 });
        let out = render(&mut r, 512);
        assert!(out.iter().all(|s| *s == 0.0));
    }

    #[test]
    fn pause_fades_out_without_a_click_and_stops() {
        let (mut r, mut link) = create(RATE);
        link.commands
            .push(EngineCommand::Load {
                deck: 0,
                track: constant_track(48_000, 0.8),
            })
            .unwrap();
        link.commands.push(EngineCommand::Play { deck: 0 }).unwrap();
        let _ = render(&mut r, 1024);
        link.commands
            .push(EngineCommand::Pause { deck: 0 })
            .unwrap();
        let out = render(&mut r, 1024);
        let max_step = out
            .as_chunks::<2>()
            .0
            .iter()
            .zip(out.as_chunks::<2>().0.iter().skip(1))
            .map(|(a, b)| (a[0] - b[0]).abs())
            .fold(0.0, f32::max);
        assert!(max_step < 0.01, "step {max_step} would click");
        assert_eq!(out[out.len() - 2], 0.0);
        let s = link.shared.decks[0].snapshot();
        assert!(!s.playing);
        assert_eq!(s.rate, 0.0);
        let paused_at = s.position;
        let _ = render(&mut r, 1024);
        assert_eq!(link.shared.decks[0].snapshot().position, paused_at);
    }

    #[test]
    fn seek_while_playing_lands_on_target() {
        let (mut r, mut link) = create(RATE);
        link.commands
            .push(EngineCommand::Load {
                deck: 0,
                track: constant_track(96_000, 0.3),
            })
            .unwrap();
        link.commands.push(EngineCommand::Play { deck: 0 }).unwrap();
        let _ = render(&mut r, 1024);
        link.commands
            .push(EngineCommand::Seek {
                deck: 0,
                frame: 50_000.0,
            })
            .unwrap();
        // The fade-out takes RAMP_FRAMES, after which the jump happens.
        let _ = render(&mut r, 1024);
        let pos = link.shared.decks[0].snapshot().position;
        let expected = 50_000.0 + (1024.0 - RAMP_FRAMES as f64);
        assert!(
            (pos - expected).abs() <= 1.0,
            "pos {pos} expected {expected}"
        );
    }

    fn loaded(frames: usize) -> (Renderer, EngineLink) {
        let (r, mut link) = create(RATE);
        let track = constant_track(frames, 0.3);
        push(&mut link, EngineCommand::Load { deck: 0, track });
        (r, link)
    }

    fn after(r: &mut Renderer, link: &mut EngineLink, command: EngineCommand) -> DeckSnapshot {
        push(link, command);
        let _ = render(r, 1024);
        link.shared.decks[0].snapshot()
    }

    #[test]
    fn the_brake_slows_the_record_evenly_and_play_picks_it_up() {
        let (mut r, mut link) = loaded(480_000);
        after(&mut r, &mut link, EngineCommand::Play { deck: 0 });
        let brake = EngineCommand::Brake { deck: 0 };
        let start = after(&mut r, &mut link, brake).position;
        let _ = render(&mut r, 20_576);
        let half = link.shared.decks[0].snapshot();
        assert!(!half.playing && (half.rate - 0.5).abs() < 0.01, "{half:?}");
        let _ = render(&mut r, 24_000);
        let end = link.shared.decks[0].snapshot();
        assert_eq!((end.rate, end.playing), (0.0, false));
        // Half of what it would have played.
        assert!((end.position - start - 21_600.0 + 1_012.0).abs() < 100.0);
        assert!(render(&mut r, 256).iter().all(|s| *s == 0.0));
        // Nothing to brake.
        assert_eq!(
            after(&mut r, &mut link, EngineCommand::Brake { deck: 0 }).rate,
            0.0
        );

        after(&mut r, &mut link, EngineCommand::Play { deck: 0 });
        for again in [
            EngineCommand::Brake { deck: 0 },
            EngineCommand::Play { deck: 0 },
        ] {
            after(&mut r, &mut link, EngineCommand::Brake { deck: 0 });
            let _ = render(&mut r, 20_000);
            push(&mut link, again);
            let _ = render(&mut r, 9_600);
            let s = link.shared.decks[0].snapshot();
            assert!(s.playing && (s.rate - 1.0).abs() < 1e-3);
        }
    }

    #[test]
    fn the_motor_takes_the_time_it_is_given() {
        let (mut r, mut link) = create(RATE);
        let (start, brake) = (0.5, 0.25);
        push(&mut link, EngineCommand::Motor { start, brake });
        // It is a setting of the player, so a new track keeps it.
        let track = constant_track(480_000, 0.3);
        push(&mut link, EngineCommand::Load { deck: 0, track });
        push(&mut link, EngineCommand::Play { deck: 0 });
        let _ = render(&mut r, 12_000);
        let half = link.shared.decks[0].snapshot();
        assert!((half.rate - 0.5).abs() < 0.01, "{}", half.rate);
        let _ = render(&mut r, 12_100);
        let up = link.shared.decks[0].snapshot();
        assert_eq!(up.rate, 1.0);
        assert!((up.position - 12_100.0).abs() < 20.0, "{}", up.position);

        after(&mut r, &mut link, EngineCommand::Brake { deck: 0 });
        let _ = render(&mut r, 4_976);
        assert!((link.shared.decks[0].snapshot().rate - 0.5).abs() < 0.01);
        // Caught on the way down, it takes only the rest of the way up.
        push(&mut link, EngineCommand::Play { deck: 0 });
        let _ = render(&mut r, 12_100);
        assert_eq!(link.shared.decks[0].snapshot().rate, 1.0);

        // A cue has to be there at once.
        push(&mut link, EngineCommand::Pause { deck: 0 });
        push(
            &mut link,
            EngineCommand::SetCue {
                deck: 0,
                frame: 0.0,
            },
        );
        push(
            &mut link,
            EngineCommand::Seek {
                deck: 0,
                frame: 0.0,
            },
        );
        let _ = render(&mut r, 1024);
        let cue = EngineCommand::Cue {
            deck: 0,
            snap: false,
        };
        assert_eq!(after(&mut r, &mut link, cue).position, 1024.0);
    }

    #[test]
    fn a_spinback_throws_the_record_back_and_lets_it_run_out() {
        let (mut r, mut link) = loaded(960_000);
        push(
            &mut link,
            EngineCommand::Seek {
                deck: 0,
                frame: 480_000.0,
            },
        );
        after(&mut r, &mut link, EngineCommand::Play { deck: 0 });
        let start = after(&mut r, &mut link, EngineCommand::Spinback { deck: 0 }).position;
        let _ = render(&mut r, 2_000);
        assert!(link.shared.decks[0].snapshot().rate < -4.5);
        let _ = render(&mut r, 56_000);
        let s = link.shared.decks[0].snapshot();
        assert_eq!((s.rate, s.playing), (0.0, false));
        // About a turn and a half of the record.
        let back = (start - s.position) / f64::from(RATE);
        assert!((2.4..3.4).contains(&back), "{back} s");

        // The start of the track stops it too.
        push(
            &mut link,
            EngineCommand::Seek {
                deck: 0,
                frame: 20_000.0,
            },
        );
        after(&mut r, &mut link, EngineCommand::Play { deck: 0 });
        after(&mut r, &mut link, EngineCommand::Spinback { deck: 0 });
        let _ = render(&mut r, 48_000);
        let s = link.shared.decks[0].snapshot();
        assert_eq!((s.position, s.rate, s.playing), (0.0, 0.0, false));
    }

    #[test]
    fn reverse_plays_backwards_until_the_start_of_the_track() {
        let (mut r, mut link) = loaded(96_000);
        let on = EngineCommand::Reverse { deck: 0, on: true };
        push(
            &mut link,
            EngineCommand::Seek {
                deck: 0,
                frame: 96_000.0,
            },
        );
        // Also from the very end, and when it was switched before the deck starts.
        push(&mut link, on);
        after(&mut r, &mut link, EngineCommand::Play { deck: 0 });
        let _ = render(&mut r, 23_976);
        let s = link.shared.decks[0].snapshot();
        assert!(s.reverse && s.playing && s.rate == -1.0);
        assert!((s.position - 71_000.0).abs() < 1.0, "{}", s.position);
        after(
            &mut r,
            &mut link,
            EngineCommand::Reverse { deck: 0, on: false },
        );
        let _ = render(&mut r, 9_600);
        assert!((link.shared.decks[0].snapshot().rate - 1.0).abs() < 1e-6);

        push(
            &mut link,
            EngineCommand::Seek {
                deck: 0,
                frame: 4_000.0,
            },
        );
        after(
            &mut r,
            &mut link,
            EngineCommand::Reverse { deck: 0, on: true },
        );
        let out = render(&mut r, 9_600);
        let s = link.shared.decks[0].snapshot();
        assert!(!s.playing && !s.reverse && s.rate == 0.0 && s.position < 300.0);
        let step = out.chunks(2).zip(out.chunks(2).skip(1));
        assert!(step.map(|(a, b)| (a[0] - b[0]).abs()).fold(0.0, f32::max) < 0.01);
    }

    #[test]
    fn the_cue_button_sets_previews_and_returns() {
        let (mut r, mut link) = loaded(96_000);
        let (r, link) = (&mut r, &mut link);
        let seek = |frame| EngineCommand::Seek { deck: 0, frame };

        // Stopped away from the cue: the cue moves here and nothing plays.
        after(r, link, seek(20_000.0));
        let s = after(
            r,
            link,
            EngineCommand::Cue {
                deck: 0,
                snap: false,
            },
        );
        assert_eq!((s.cue, s.position, s.playing), (20_000.0, 20_000.0, false));

        // Stopped on it: plays while held, then goes back.
        let s = after(
            r,
            link,
            EngineCommand::Cue {
                deck: 0,
                snap: false,
            },
        );
        assert!(s.playing && s.previewing);
        assert_eq!(s.position, 21_024.0);
        let s = after(r, link, EngineCommand::CueEnd { deck: 0 });
        assert_eq!((s.position, s.playing), (20_000.0, false));
        assert!(!s.previewing && s.rate == 0.0);

        // Play while it is held keeps the deck going.
        after(
            r,
            link,
            EngineCommand::Cue {
                deck: 0,
                snap: false,
            },
        );
        let s = after(r, link, EngineCommand::Play { deck: 0 });
        assert!(s.playing && !s.previewing);
        let s = after(r, link, EngineCommand::CueEnd { deck: 0 });
        assert!(s.playing && s.position > 22_000.0);

        // Playing: stops and goes back, and letting go changes nothing.
        let s = after(
            r,
            link,
            EngineCommand::Cue {
                deck: 0,
                snap: false,
            },
        );
        assert_eq!((s.position, s.playing), (20_000.0, false));
        let s = after(r, link, EngineCommand::CueEnd { deck: 0 });
        assert_eq!((s.position, s.playing), (20_000.0, false));

        // Under a hand it marks the spot.
        after(r, link, seek(30_000.0));
        after(r, link, EngineCommand::ScratchGrab { deck: 0 });
        let s = after(
            r,
            link,
            EngineCommand::Cue {
                deck: 0,
                snap: false,
            },
        );
        assert!((s.cue - 30_000.0).abs() < 1.0 && !s.previewing);
    }

    #[test]
    fn hot_cues_jump_while_playing_and_preview_while_stopped() {
        let (mut r, mut link) = loaded(96_000);
        let (r, link) = (&mut r, &mut link);
        let hot = |frame| EngineCommand::HotCue {
            deck: 0,
            frame,
            end: None,
            snap: false,
        };

        let s = after(r, link, hot(40_000.0));
        assert!(s.previewing && s.position == 41_024.0);
        // Another one takes over, and it is where the deck stops.
        let s = after(r, link, hot(60_000.0));
        assert!(s.previewing && s.position > 60_000.0);
        let s = after(r, link, EngineCommand::CueEnd { deck: 0 });
        assert_eq!((s.position, s.playing), (60_000.0, false));

        after(r, link, EngineCommand::Play { deck: 0 });
        let s = after(r, link, hot(10_000.0));
        assert!(s.playing && !s.previewing);
        assert!((s.position - (11_024.0 - f64::from(RAMP_FRAMES))).abs() <= 1.0);
        let s = after(r, link, EngineCommand::CueEnd { deck: 0 });
        assert!(s.playing && s.position > 11_000.0);

        // Letting go while a hand is on the record leaves the record to the hand.
        after(r, link, EngineCommand::Pause { deck: 0 });
        after(r, link, hot(50_000.0));
        after(r, link, EngineCommand::ScratchGrab { deck: 0 });
        let s = after(r, link, EngineCommand::CueEnd { deck: 0 });
        assert!(
            !s.playing && s.position > 51_000.0 && s.position < 51_600.0,
            "{s:?}"
        );

        // The cue point itself never moved.
        assert_eq!(s.cue, 0.0);
    }

    #[test]
    fn cues_keep_the_attack_and_do_not_click() {
        let (mut r, mut link) = loaded(96_000);
        push(
            &mut link,
            EngineCommand::HotCue {
                deck: 0,
                frame: 40_000.0,
                end: None,
                snap: false,
            },
        );
        let out = render(&mut r, 2048);
        let left: Vec<f32> = out.iter().step_by(2).copied().collect();
        let first = left.iter().position(|s| *s > 0.0).unwrap();
        let full = left.iter().position(|s| *s > 0.95 * left[2047]).unwrap();
        // The EQ takes a moment to settle on top of the 48 frame fade; playing takes over 256.
        assert!(full - first < 160, "{} frames to full level", full - first);
        assert!(left.windows(2).all(|w| (w[1] - w[0]).abs() < 0.03));
    }

    #[test]
    fn a_jump_away_from_the_end_of_the_track_is_not_lost() {
        let (mut r, mut link) = loaded(10_000);
        let (r, link) = (&mut r, &mut link);
        after(
            r,
            link,
            EngineCommand::Seek {
                deck: 0,
                frame: 8_876.0,
            },
        );
        // 100 frames before the end: too few to fade out.
        after(r, link, EngineCommand::Play { deck: 0 });
        let s = after(
            r,
            link,
            EngineCommand::Seek {
                deck: 0,
                frame: 1_000.0,
            },
        );
        assert!(s.playing && s.position > 1_500.0 && s.position < 2_024.0);
    }

    #[test]
    fn seek_while_paused_is_immediate() {
        let (mut r, mut link) = create(RATE);
        link.commands
            .push(EngineCommand::Load {
                deck: 0,
                track: constant_track(96_000, 0.3),
            })
            .unwrap();
        link.commands
            .push(EngineCommand::Seek {
                deck: 0,
                frame: 1234.0,
            })
            .unwrap();
        let _ = render(&mut r, 64);
        assert_eq!(link.shared.decks[0].snapshot().position, 1234.0);
    }

    #[test]
    fn playback_stops_at_end_of_track() {
        let (mut r, mut link) = create(RATE);
        link.commands
            .push(EngineCommand::Load {
                deck: 0,
                track: constant_track(1000, 0.3),
            })
            .unwrap();
        link.commands.push(EngineCommand::Play { deck: 0 }).unwrap();
        let out = render(&mut r, 2048);
        let s = link.shared.decks[0].snapshot();
        assert!(!s.playing);
        assert_eq!(s.position, 1000.0);
        assert!(out[2 * 1500..].iter().all(|&x| x == 0.0));
    }

    #[test]
    fn replaced_tracks_go_to_the_garbage_queue() {
        let (mut r, mut link) = create(RATE);
        let first = constant_track(100, 0.1);
        let first_id = first.id();
        link.commands
            .push(EngineCommand::Load {
                deck: 0,
                track: first,
            })
            .unwrap();
        link.commands
            .push(EngineCommand::Load {
                deck: 0,
                track: constant_track(100, 0.2),
            })
            .unwrap();
        let _ = render(&mut r, 64);
        let retired = link.garbage.pop().unwrap();
        assert_eq!(retired.id(), first_id);
        link.commands
            .push(EngineCommand::Unload { deck: 0 })
            .unwrap();
        let _ = render(&mut r, 64);
        assert!(link.garbage.pop().is_ok());
        assert_eq!(link.shared.decks[0].snapshot().track_id, 0);
    }

    #[test]
    fn out_of_range_deck_commands_are_ignored() {
        let (mut r, mut link) = create(RATE);
        link.commands
            .push(EngineCommand::Load {
                deck: 99,
                track: constant_track(10, 0.1),
            })
            .unwrap();
        link.commands
            .push(EngineCommand::Play { deck: 99 })
            .unwrap();
        let _ = render(&mut r, 64);
        assert!(link.garbage.pop().is_ok());
    }

    #[test]
    fn interpolation_is_exact_on_integer_positions() {
        let buffer = Arc::new(TrackBuffer::new(RATE, 8));
        let mut w = TrackWriter::new(buffer.clone());
        w.push_interleaved(&[0.0, 0.0, 1.0, 1.0, 2.0, 2.0, 3.0, 3.0]);
        w.finish();
        let ready = buffer.frames_ready();
        assert_eq!(cubic(&buffer, 2.0, ready), [2.0, 2.0]);
        // Catmull-Rom reproduces a linear ramp between interior points.
        let mid = cubic(&buffer, 1.5, ready);
        assert!((mid[0] - 1.5).abs() < 1e-6);
    }

    /// Deck 0 (loud) on the left of the crossfader, deck 1 (0.2) on the right with its fader
    /// closed and its headphone button on. The left side is open.
    fn cueing(output: crate::mixer::PhonesOutput) -> (Renderer, EngineLink) {
        let (r, mut link) = create(RATE);
        for (deck, sample) in [(0, 0.4), (1, 0.2)] {
            push(
                &mut link,
                EngineCommand::Load {
                    deck,
                    track: constant_track(96_000, sample),
                },
            );
            push(&mut link, EngineCommand::Play { deck });
        }
        for control in [
            MixerControl::Crossfader { position: -1.0 },
            MixerControl::Fader {
                deck: 1,
                level: 0.0,
            },
            MixerControl::Cue { deck: 1, on: true },
            MixerControl::PhonesLevel { db: 0.0 },
            MixerControl::PhonesOutput { output },
        ] {
            push(&mut link, EngineCommand::Mixer(control));
        }
        (r, link)
    }

    /// The last frame of outputs 1 to 4 after everything has settled.
    fn settled(r: &mut Renderer) -> [f32; 4] {
        let out = render(r, 4096);
        let [a, b] = *r.phones(4096).last().unwrap();
        [out[8190], out[8191], a, b]
    }

    fn assert_close(actual: [f32; 4], wanted: [f32; 4]) {
        for (a, w) in actual.iter().zip(wanted) {
            assert!((a - w).abs() < 1e-3, "{actual:?}, wanted {wanted:?}");
        }
    }

    #[test]
    fn cued_channels_reach_only_the_headphones() {
        use crate::mixer::PhonesOutput;

        let (mut r, mut link) = cueing(PhonesOutput::Outputs34);
        assert_close(settled(&mut r), [0.4, 0.4, 0.2, 0.2]);
        // Both in full in the middle of the mix, only the master at the end.
        push(
            &mut link,
            EngineCommand::Mixer(MixerControl::PhonesMix { mix: 0.5 }),
        );
        assert_close(settled(&mut r), [0.4, 0.4, 0.6, 0.6]);
        push(
            &mut link,
            EngineCommand::Mixer(MixerControl::PhonesMix { mix: 1.0 }),
        );
        // The master knob turns the room down, not the headphones.
        push(
            &mut link,
            EngineCommand::Mixer(MixerControl::Master { db: -20.0 }),
        );
        assert_close(settled(&mut r), [0.04, 0.04, 0.4, 0.4]);
        // Off means silent on 3 and 4 and an untouched master.
        push(
            &mut link,
            EngineCommand::Mixer(MixerControl::PhonesOutput {
                output: PhonesOutput::Off,
            }),
        );
        assert_close(settled(&mut r), [0.04, 0.04, 0.0, 0.0]);
    }

    #[test]
    fn split_puts_the_master_left_and_the_headphones_right() {
        use crate::mixer::PhonesOutput;

        let (mut r, mut link) = cueing(PhonesOutput::Split);
        assert_close(settled(&mut r), [0.4, 0.2, 0.0, 0.0]);
        // Switching back fades instead of clicking.
        push(
            &mut link,
            EngineCommand::Mixer(MixerControl::PhonesOutput {
                output: PhonesOutput::Off,
            }),
        );
        let out = render(&mut r, 1024);
        let right: Vec<f32> = out.iter().skip(1).step_by(2).copied().collect();
        assert!(right.windows(2).all(|w| (w[1] - w[0]).abs() < 0.01));
        assert!((right[1023] - 0.4).abs() < 1e-3);
    }

    #[test]
    fn the_headphones_are_limited_too() {
        let (mut r, mut link) = cueing(crate::mixer::PhonesOutput::Outputs34);
        for control in [
            MixerControl::Trim { deck: 1, db: 12.0 },
            MixerControl::Cue { deck: 0, on: true },
            MixerControl::PhonesMix { mix: 0.5 },
        ] {
            push(&mut link, EngineCommand::Mixer(control));
        }
        settled(&mut r);
        assert!(r.phones(4096).iter().flatten().all(|s| s.abs() < 0.945));
    }
}
