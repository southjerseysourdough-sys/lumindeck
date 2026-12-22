//! Key lock and key shift for one deck: plays the track at the deck's tempo in a chosen key.
//!
//! The turntable model in [`platter`](crate::platter) decides where the record is; this module
//! only changes how that stretch of the track sounds. Because the whole track is in memory, the
//! stretcher is fed ahead of the playhead by its own latency, so its output lines up with the
//! playhead exactly and beats stay where the waveform shows them.
//!
//! The key comes from the speed the track is read at, and the stretcher then restores the tempo:
//! reading at normal speed keeps the original key, reading 2^(1/12) faster is a semitone up. That
//! is exact at any pitch, unlike shifting the spectrum, which drifts by several cents on low notes.
//!
//! A stretcher needs a run-up before it makes sound. A stopped deck does it silently at its
//! playhead, so Play starts in key. After a jump or a scratch the deck plays like a plain turntable
//! while the run-up catches up at several times real speed, then cross-fades.

use lumindeck_stretch::Stretch;

use crate::looping::Source;

/// Most frames rendered in one go.
pub const CHUNK: usize = 256;
/// Input for one chunk: the fastest deck shifted an octave down needs 4.8 frames per output frame.
const MAX_INPUT: usize = CHUNK * 6;
const WINDOW_S: f64 = 0.12;
const INTERVAL_S: f64 = 0.03;
/// Run-up speed relative to real time. Higher joins sooner but costs more per callback.
const CATCH_UP: usize = 5;
/// Cross-fade between the plain and the stretched sound, in seconds.
const FADE_S: f64 = 0.008;
/// Speeds the stretcher may join and keep playing at.
const SPEEDS: std::ops::RangeInclusive<f64> = 0.4..=2.4;
/// Furthest key shift either way.
pub const MAX_SEMITONES: i32 = 12;

/// Where the stretcher is compared with the deck.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Phase {
    /// Knows nothing about the audio around the playhead.
    Cold,
    /// Running up to the playhead. Fed up to `head`.
    Warming { head: f64 },
    /// In step with the playhead. Fed up to `head`.
    Live { head: f64 },
}

/// How the record is moving, which decides whether the stretched sound may be used.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Motion {
    /// The motor turns it at its set speed.
    Steady,
    /// The motor is still pulling it there. Fine to keep playing in key, but not to join.
    Settling,
    /// A hand or friction moves it, so it must sound like vinyl.
    Free,
}

#[derive(Debug)]
pub struct KeyLock {
    stretch: Stretch,
    locked: bool,
    semitones: i32,
    phase: Phase,
    /// Playhead and speed the stretcher was last in step with.
    at: f64,
    /// Speed used to look ahead. Follows the deck slowly so a sudden change never runs backwards.
    lead_speed: f64,
    /// Speed the track is read at, which sets the key. Glides when the key changes.
    read_speed: f64,
    /// 0 plays the plain turntable, 1 the stretched sound.
    mix: f32,
    mix_step: f32,
    fading_in: bool,
    /// What it has read ahead will not be played: fade to the plain sound and run up again.
    stale: bool,
    history: Box<[f32]>,
    input: Box<[f32]>,
    output: Box<[f32]>,
}

impl KeyLock {
    pub fn new(sample_rate: u32) -> Self {
        let rate = f64::from(sample_rate.max(8000));
        let stretch = Stretch::new((rate * WINDOW_S) as usize, (rate * INTERVAL_S) as usize);
        Self {
            history: vec![0.0; stretch.window() * 2].into(),
            input: vec![0.0; MAX_INPUT * 2].into(),
            output: vec![0.0; CHUNK * 2].into(),
            stretch,
            locked: false,
            semitones: 0,
            phase: Phase::Cold,
            at: 0.0,
            lead_speed: 1.0,
            read_speed: 1.0,
            mix: 0.0,
            mix_step: (1.0 / (FADE_S * rate)) as f32,
            fading_in: false,
            stale: false,
        }
    }

    pub fn locked(&self) -> bool {
        self.locked
    }

    pub fn semitones(&self) -> i32 {
        self.semitones
    }

    pub fn set_locked(&mut self, on: bool) {
        self.locked = on;
    }

    pub fn set_semitones(&mut self, semitones: i32) {
        self.semitones = semitones.clamp(-MAX_SEMITONES, MAX_SEMITONES);
    }

    /// The playhead jumped or the track changed while the deck was silent.
    pub fn jumped(&mut self) {
        self.phase = Phase::Cold;
        self.mix = 0.0;
        self.stale = false;
    }

    /// The playhead moved by `offset` to a place where the track reads the same as where it was.
    pub fn moved(&mut self, offset: f64) {
        self.at += offset;
        if let Phase::Warming { head } | Phase::Live { head } = &mut self.phase {
            *head += offset;
        }
    }

    /// The track will not go on the way it did. `clear` tells whether what was read so far, up to
    /// a position, still holds.
    pub fn rerouted(&mut self, clear: impl Fn(f64) -> bool) {
        match self.phase {
            Phase::Warming { head } if !clear(head) => self.jumped(),
            Phase::Live { head } if !clear(head) => self.stale = true,
            _ => {}
        }
    }

    fn wanted(&self) -> bool {
        self.locked || self.semitones != 0
    }

    /// Track position to have read up to so that `playhead` is at the output.
    fn head_for(&self, playhead: f64) -> f64 {
        playhead
            + self.stretch.input_latency() as f64 * self.read_speed
            + self.stretch.output_latency() as f64 * self.lead_speed
    }

    /// Read speed that gives the chosen key while the deck runs at `speed`.
    fn key_speed(&self, speed: f64) -> f64 {
        let base = if self.locked { 1.0 } else { speed };
        base * (f64::from(self.semitones) / 12.0).exp2()
    }

    /// Reads the track from `head` to about `goal` and makes `frames` of output. Returns how far
    /// it read, which is within half a step of `goal`.
    fn feed(&mut self, source: Source, head: f64, goal: f64, frames: usize) -> f64 {
        let count = ((goal - head) / self.read_speed).round().max(0.0) as usize;
        let count = count.min(MAX_INPUT);
        read(source, head, self.read_speed, &mut self.input[..count * 2]);
        self.stretch
            .process(&self.input[..count * 2], &mut self.output[..frames * 2]);
        head + count as f64 * self.read_speed
    }

    /// Runs the stretcher toward `playhead`, spending at most `budget` output frames.
    fn warm(&mut self, source: Source, playhead: f64, speed: f64, budget: usize) {
        if self.phase == Phase::Cold {
            self.lead_speed = speed;
            self.read_speed = self.key_speed(speed);
            let goal = self.head_for(playhead);
            if !source.has(goal) {
                return;
            }
            // Until this much output has passed the stretcher has not reached full level.
            let run_up = self.stretch.output_latency() as f64 * speed;
            // Whole frames, so an unshifted track is read without interpolation.
            let head = (goal - run_up).round();
            let start = head - self.stretch.window() as f64 * self.read_speed;
            read(source, start, self.read_speed, &mut self.history);
            self.stretch.seek(&self.history, speed / self.read_speed);
            self.phase = Phase::Warming { head };
        }
        let mut left = budget;
        while let Phase::Warming { head } = self.phase {
            let goal = self.head_for(playhead);
            if !source.has(goal) {
                self.phase = Phase::Cold;
                return;
            }
            let missing = ((goal - head).max(0.0) / speed).round() as usize;
            let frames = missing.min(CHUNK);
            if frames > left {
                return;
            }
            left -= frames;
            if frames == missing {
                let head = self.feed(source, head, goal, frames);
                self.at = playhead;
                self.phase = Phase::Live { head };
            } else {
                let head = self.feed(source, head, head + frames as f64 * speed, frames);
                self.phase = Phase::Warming { head };
            }
        }
    }

    /// Call instead of [`render`](Self::render) while the deck is stopped at `playhead`.
    pub fn idle(&mut self, source: Source, playhead: f64, speed: f64, frames: usize) {
        if !self.wanted() || !SPEEDS.contains(&speed) {
            self.jumped();
            return;
        }
        let moved = (self.at - playhead).abs() > 0.5
            || (self.lead_speed - speed).abs() > 1e-3
            || (self.read_speed - self.key_speed(speed)).abs() > 1e-6;
        if moved || self.phase == Phase::Cold {
            self.jumped();
            self.at = playhead;
        }
        self.warm(source, playhead, speed, frames * CATCH_UP);
        // Silent now, so the next Play can start in key without a fade.
        self.mix = if self.audible() { 1.0 } else { 0.0 };
    }

    /// Prepares the stretched sound for the next `frames` frames, during which the playhead moves
    /// from `from` to `to` and ends at `speed`.
    pub fn render(
        &mut self,
        source: Source,
        from: f64,
        to: f64,
        speed: f64,
        motion: Motion,
        frames: usize,
    ) {
        if (self.at - from).abs() > 0.5 && self.audible() {
            self.jumped();
        }
        let live = self.audible();
        let allowed = match motion {
            Motion::Steady => true,
            Motion::Settling => live,
            Motion::Free => false,
        } && self.wanted()
            && !self.stale
            && SPEEDS.contains(&speed);
        self.fading_in = allowed;
        if allowed && !live {
            self.warm(source, from, speed, frames * CATCH_UP);
        }
        let Phase::Live { head } = self.phase else {
            if !allowed {
                self.jumped();
            }
            return;
        };
        if !allowed && self.mix <= 0.0 {
            self.jumped();
            return;
        }

        let follow = (frames as f64 / self.stretch.output_latency() as f64).min(1.0);
        let lead = speed.clamp(*SPEEDS.start(), *SPEEDS.end());
        self.lead_speed += (lead - self.lead_speed) * follow;
        // A new key glides in as fast as it can while reading always moves forward: changing the
        // read speed also moves the look-ahead, by up to half of what this block plays.
        let most = 0.5 * lead * frames as f64 / self.stretch.input_latency() as f64;
        let key = self.key_speed(lead);
        self.read_speed += (key - self.read_speed).clamp(-most, most);
        let goal = self.head_for(to);
        if !source.has(goal) {
            // The decoder is behind; the plain path only needs audio at the playhead.
            self.jumped();
            return;
        }
        let head = self.feed(source, head, goal, frames);
        self.phase = Phase::Live { head };
        self.at = to;
    }

    /// True when the plain sound would not be heard in the next blended frame.
    #[inline]
    pub fn covers(&self) -> bool {
        self.fading_in && self.mix >= 1.0 && self.audible()
    }

    fn audible(&self) -> bool {
        matches!(self.phase, Phase::Live { .. })
    }

    /// Blends frame `index` of the last [`render`](Self::render) with the plain sound.
    #[inline]
    pub fn blend(&mut self, index: usize, plain: [f32; 2]) -> [f32; 2] {
        if !self.audible() {
            return plain;
        }
        let step = if self.fading_in {
            self.mix_step
        } else {
            -self.mix_step
        };
        self.mix = (self.mix + step).clamp(0.0, 1.0);
        let wet = [self.output[index * 2], self.output[index * 2 + 1]];
        std::array::from_fn(|c| plain[c] + (wet[c] - plain[c]) * self.mix)
    }
}

/// Reads interleaved audio from `from` in steps of `speed`, with silence outside the track.
fn read(source: Source, from: f64, speed: f64, into: &mut [f32]) {
    for (i, frame) in into.as_chunks_mut::<2>().0.iter_mut().enumerate() {
        *frame = source.read(from + i as f64 * speed);
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use crate::mixer::{MixerControl, Side};
    use crate::renderer::{EngineCommand, EngineLink, Renderer, create};
    use crate::track::{TrackBuffer, TrackWriter};

    const RATE: u32 = 48_000;
    const BLOCK: usize = 144;

    fn track(seconds: usize, source: impl Fn(usize) -> f32) -> Arc<TrackBuffer> {
        let frames = RATE as usize * seconds;
        let buffer = Arc::new(TrackBuffer::new(RATE, frames));
        let mut w = TrackWriter::new(buffer.clone());
        let audio: Vec<f32> = (0..frames).flat_map(|i| [source(i); 2]).collect();
        w.push_interleaved(&audio);
        w.finish();
        buffer
    }

    fn sine(i: usize) -> f32 {
        (0.4 * (std::f64::consts::TAU * 440.0 * i as f64 / f64::from(RATE)).sin()) as f32
    }

    /// Half a second between short bursts.
    fn clicks(i: usize) -> f32 {
        let at = i % 24_000;
        if at < 96 {
            (at as f32 * 0.6).sin() * 0.8
        } else {
            0.0
        }
    }

    struct Rig {
        renderer: Renderer,
        link: EngineLink,
    }

    impl Rig {
        fn new(track: Arc<TrackBuffer>, pitch: f64) -> Self {
            let (renderer, link) = create(RATE);
            let mut rig = Self { renderer, link };
            rig.send(EngineCommand::Mixer(MixerControl::Assignment {
                deck: 0,
                side: Side::Thru,
            }));
            rig.send(EngineCommand::Load { deck: 0, track });
            rig.send(EngineCommand::SetPitch {
                deck: 0,
                ratio: pitch,
            });
            rig
        }

        fn send(&mut self, command: EngineCommand) {
            self.link.commands.push(command).unwrap();
        }

        fn lock(&mut self, on: bool) {
            self.send(EngineCommand::KeyLock { deck: 0, on });
        }

        /// Left channel of the next `ms` milliseconds.
        fn run(&mut self, ms: usize) -> Vec<f32> {
            let mut all = Vec::new();
            let mut out = [0.0; BLOCK * 2];
            for _ in 0..(ms * RATE as usize / 1000).div_ceil(BLOCK) {
                self.renderer.process(&mut out, 0);
                all.extend(out.iter().step_by(2));
            }
            all
        }

        fn position(&self) -> f64 {
            self.link.shared.decks[0].snapshot().position
        }
    }

    /// Frequency from the first to the last rising zero crossing.
    fn hz(signal: &[f32]) -> f64 {
        let crossings: Vec<f64> = signal
            .windows(2)
            .enumerate()
            .filter(|(_, w)| w[0] < 0.0 && w[1] >= 0.0)
            .map(|(i, w)| i as f64 + f64::from(-w[0] / (w[1] - w[0])))
            .collect();
        (crossings.len() - 1) as f64 * f64::from(RATE)
            / (crossings[crossings.len() - 1] - crossings[0])
    }

    fn assert_hz(signal: &[f32], expected: f64) {
        let cents = 1200.0 * (hz(signal) / expected).log2();
        assert!(cents.abs() < 2.0, "{} Hz, wanted {expected}", hz(signal));
    }

    fn ms(signal: &[f32], from: usize) -> &[f32] {
        &signal[from * RATE as usize / 1000..]
    }

    /// Largest jump between neighbouring samples, for finding clicks.
    fn roughest(signal: &[f32]) -> f32 {
        signal
            .windows(2)
            .fold(0.0, |m, w| m.max((w[1] - w[0]).abs()))
    }

    #[test]
    fn a_stopped_deck_starts_in_key_from_the_first_sound() {
        let mut rig = Rig::new(track(4, sine), 1.08);
        rig.lock(true);
        rig.run(60);
        rig.send(EngineCommand::Play { deck: 0 });
        let out = rig.run(500);
        assert_hz(&out[600..4800], 440.0);
        assert_hz(ms(&out, 100), 440.0);
        let expected = out.len() as f64 * 1.08;
        assert!((rig.position() - expected).abs() < 1e-6, "tempo unchanged");
    }

    #[test]
    fn off_means_the_key_follows_the_tempo() {
        let mut rig = Rig::new(track(4, sine), 1.08);
        rig.send(EngineCommand::Play { deck: 0 });
        assert_hz(ms(&rig.run(500), 20), 440.0 * 1.08);
        // Switching while playing takes over within about 30 ms, and lets go again.
        rig.lock(true);
        let out = rig.run(500);
        assert_hz(ms(&out, 45), 440.0);
        assert!(roughest(&out) < 0.045, "{}", roughest(&out));
        rig.lock(false);
        assert_hz(ms(&rig.run(500), 20), 440.0 * 1.08);
    }

    #[test]
    fn key_shift_works_with_and_without_key_lock() {
        let mut rig = Rig::new(track(6, sine), 1.05);
        rig.send(EngineCommand::KeyShift {
            deck: 0,
            semitones: 3,
        });
        rig.send(EngineCommand::Play { deck: 0 });
        let up = 2.0f64.powf(3.0 / 12.0);
        assert_hz(ms(&rig.run(800), 200), 440.0 * 1.05 * up);
        rig.lock(true);
        assert_hz(ms(&rig.run(800), 200), 440.0 * up);
        rig.send(EngineCommand::KeyShift {
            deck: 0,
            semitones: -99,
        });
        assert_hz(ms(&rig.run(800), 200), 220.0);
        let snapshot = rig.link.shared.decks[0].snapshot();
        assert_eq!((snapshot.key_lock, snapshot.key_shift), (true, -12));
    }

    #[test]
    fn returns_to_key_after_a_jump_without_a_click() {
        let mut rig = Rig::new(track(6, sine), 1.08);
        rig.lock(true);
        rig.run(60);
        rig.send(EngineCommand::Play { deck: 0 });
        rig.run(300);
        rig.send(EngineCommand::Seek {
            deck: 0,
            frame: 150_000.0,
        });
        let out = rig.run(400);
        assert!(roughest(&out) < 0.045, "{}", roughest(&out));
        assert_hz(ms(&out, 50), 440.0);
        assert!(rig.position() > 150_000.0);
    }

    #[test]
    fn a_scratch_sounds_like_vinyl_and_key_lock_comes_back_after_it() {
        let mut rig = Rig::new(track(8, sine), 1.08);
        rig.lock(true);
        rig.run(60);
        rig.send(EngineCommand::Play { deck: 0 });
        rig.run(300);
        rig.send(EngineCommand::ScratchGrab { deck: 0 });
        let held = rig.run(200);
        assert!(
            ms(&held, 150).iter().all(|s| s.abs() < 0.01),
            "a held record is silent"
        );
        // Pull the record at half speed: vinyl drops an octave.
        let mut pulled = Vec::new();
        for _ in 0..100 {
            rig.send(EngineCommand::ScratchMove {
                deck: 0,
                frames: 72.0,
            });
            pulled.extend(rig.run(3));
        }
        assert_hz(ms(&pulled, 150), 220.0);
        rig.send(EngineCommand::ScratchRelease { deck: 0 });
        let out = rig.run(500);
        assert!(roughest(&out) < 0.045, "{}", roughest(&out));
        assert_hz(ms(&out, 120), 440.0);
    }

    #[test]
    fn beats_stay_where_the_playhead_says() {
        let times = |locked: bool| {
            let mut rig = Rig::new(track(6, clicks), 1.08);
            rig.lock(locked);
            rig.run(60);
            rig.send(EngineCommand::Play { deck: 0 });
            // A nudge on the way must not leave an offset behind.
            rig.run(600);
            rig.send(EngineCommand::Bend {
                deck: 0,
                ratio: 1.04,
            });
            rig.run(300);
            rig.send(EngineCommand::Bend {
                deck: 0,
                ratio: 1.0,
            });
            let out = rig.run(3000);
            // Middle of the energy of each burst, after the nudge has settled.
            let mut middles = Vec::new();
            let mut i = 24_000;
            while i + 2400 < out.len() && middles.len() < 3 {
                let window = &out[i - 1200..i + 2400];
                let energy: f64 = window.iter().map(|s| f64::from(s * s)).sum();
                if out[i].abs() < 0.2 || energy == 0.0 {
                    i += 1;
                    continue;
                }
                let moment: f64 = window
                    .iter()
                    .enumerate()
                    .map(|(n, s)| f64::from(s * s) * n as f64)
                    .sum();
                middles.push((i as f64 - 1200.0 + moment / energy) / 48.0);
                i += 12_000;
            }
            middles
        };
        let (plain, locked) = (times(false), times(true));
        assert_eq!((plain.len(), locked.len()), (3, 3));
        for (a, b) in plain.iter().zip(&locked) {
            assert!((a - b).abs() < 1.5, "{a} ms plain, {b} ms locked");
        }
    }

    #[test]
    fn waits_for_the_decoder_and_plays_to_the_end() {
        let frames = RATE as usize * 2;
        let buffer = Arc::new(TrackBuffer::new(RATE, frames));
        let mut w = TrackWriter::new(buffer.clone());
        let audio: Vec<f32> = (0..frames).flat_map(|i| [sine(i); 2]).collect();
        // Enough to play, too little to look ahead.
        let some = crate::track::CHUNK_FRAMES;
        w.push_interleaved(&audio[..2 * some]);
        let mut rig = Rig::new(buffer, 1.08);
        rig.lock(true);
        rig.send(EngineCommand::Seek {
            deck: 0,
            frame: some as f64 - 6000.0,
        });
        rig.run(60);
        rig.send(EngineCommand::Play { deck: 0 });
        assert_hz(ms(&rig.run(100), 10), 440.0 * 1.08);
        w.push_interleaved(&audio[2 * some..]);
        w.finish();
        assert_hz(ms(&rig.run(500), 50), 440.0);
        let tail = rig.run(3000);
        assert!(tail[tail.len() - 1000..].iter().all(|&s| s == 0.0));
        assert_eq!(rig.position(), frames as f64);
    }
}
