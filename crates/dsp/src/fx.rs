//! Effects that move with the beat. One [`Fx`] is one effect unit on one channel; it owns the
//! memory of every kind of effect, so changing the kind allocates nothing.

use serde::{Deserialize, Serialize};
use std::f64::consts::{PI, TAU};

use crate::delay::DelayLine;
use crate::filter::SweepFilter;
use crate::{Frame, Ramp, tidy};

/// The longest echo. Longer ones are halved until they fit, so they stay on the beat.
const LONGEST_ECHO_S: f64 = 4.0;
/// Turning on and off, and leaving one kind for another.
const FADE_S: f64 = 0.008;
/// Quieter than this (-100 dB) a tail counts as silent.
const SILENT: f64 = 1e-5;
/// Tempo without a track to follow: 120 BPM.
const FREE_BEAT_S: f64 = 0.5;
/// Slow maths is done once per this many frames.
const CONTROL_FRAMES: u32 = 16;
/// The gate moves this long before the beat, so it is open for the start of a hit on the beat and
/// closed for one in between.
const GATE_LEAD_S: f64 = 0.004;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FxKind {
    /// Repeats that get darker and quieter.
    #[default]
    Echo,
    /// A room that dies away over the length.
    Reverb,
    Flanger,
    Phaser,
    /// A low pass that closes and opens again.
    Filter,
    /// Fewer bits and a lower sample rate, hardest on the beat.
    Crush,
    /// Sound for the first half of the length, then none.
    Gate,
}

impl FxKind {
    pub const ALL: [Self; 7] = [
        Self::Echo,
        Self::Reverb,
        Self::Flanger,
        Self::Phaser,
        Self::Filter,
        Self::Crush,
        Self::Gate,
    ];

    /// The longest useful length in beats.
    pub fn longest(self) -> f32 {
        match self {
            Self::Echo | Self::Gate => 4.0,
            _ => 16.0,
        }
    }

    /// It is added to the sound and rings on when it is turned off. The others replace the sound.
    fn rings(self) -> bool {
        matches!(self, Self::Echo | Self::Reverb)
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FxSettings {
    pub kind: FxKind,
    pub on: bool,
    /// Length of the effect, in beats.
    pub beats: f32,
    /// From 0 (nothing) to 1.
    pub amount: f32,
}

/// Where the music is at the start of a block.
#[derive(Debug, Clone, Copy)]
pub struct FxBeat {
    /// Beat number, with fractions.
    pub at: f64,
    /// Frames that a beat takes as it is played.
    pub length: f64,
}

fn mix(from: Frame, to: Frame, amount: f64) -> Frame {
    std::array::from_fn(|c| from[c] + (to[c] - from[c]) * amount)
}

/// Share of the way to go per frame, to be most of the way there after `seconds`.
fn smoothing(rate: f64, seconds: f64) -> f64 {
    1.0 - (-1.0 / (rate * seconds)).exp()
}

/// 0 at the start of the length, 1 in the middle.
fn wave(phase: f64) -> f64 {
    0.5 - 0.5 * (phase * TAU).cos()
}

#[derive(Debug)]
struct Echo {
    line: DelayLine<2>,
    delay: usize,
    /// Another delay is faded in, as moving the old one there would bend the pitch or click.
    next: usize,
    fade: f64,
    fade_step: f64,
    high: Frame,
    low: Frame,
    high_cut: f64,
    low_cut: f64,
}

impl Echo {
    fn new(rate: f64) -> Self {
        Self {
            line: DelayLine::new((rate * LONGEST_ECHO_S) as usize),
            delay: 1,
            next: 1,
            fade: 0.0,
            fade_step: 1.0 / (rate * 0.02),
            high: [0.0; 2],
            low: [0.0; 2],
            high_cut: 1.0 - (-TAU * 5000.0 / rate).exp(),
            low_cut: 1.0 - (-TAU * 120.0 / rate).exp(),
        }
    }

    fn clear(&mut self) {
        self.line.clear();
        self.high = [0.0; 2];
        self.low = [0.0; 2];
    }

    fn fit(&self, frames: f64) -> usize {
        let longest = self.line.longest() as f64;
        let mut frames = if frames.is_finite() {
            frames.max(1.0)
        } else {
            longest
        };
        while frames > longest {
            frames *= 0.5;
        }
        (frames.round() as usize).max(1)
    }

    #[inline]
    fn run(&mut self, x: Frame, wanted: usize, feedback: f64) -> Frame {
        if self.line.is_empty() {
            self.delay = wanted;
            self.next = wanted;
        } else if self.next == self.delay && wanted.abs_diff(self.delay) > self.delay / 1000 {
            self.next = wanted;
            self.fade = 0.0;
        }
        let mut heard = self.line.read(self.delay).map(f64::from);
        if self.next != self.delay {
            self.fade += self.fade_step;
            heard = mix(
                heard,
                self.line.read(self.next).map(f64::from),
                self.fade.min(1.0),
            );
            if self.fade >= 1.0 {
                self.delay = self.next;
            }
        }
        self.line.push(std::array::from_fn(|c| {
            self.high[c] += (heard[c] - self.high[c]) * self.high_cut;
            self.low[c] += (self.high[c] - self.low[c]) * self.low_cut;
            (x[c] + (self.high[c] - self.low[c]) * feedback) as f32
        }));
        heard
    }
}

const LINES: usize = 8;
/// No two share a factor worth hearing, so the echoes do not pile up into a ring.
const LINE_MS: [f64; LINES] = [29.7, 37.1, 41.1, 43.7, 53.3, 59.9, 67.7, 73.1];
const SPREAD_MS: [f64; 2] = [5.3, 8.9];
const SPREAD: f64 = 0.6;

/// A feedback delay network: eight delays that feed all of each other.
#[derive(Debug)]
struct Reverb {
    lines: DelayLine<LINES>,
    lengths: [usize; LINES],
    /// What each line keeps per round, and where that is going: a jump would click.
    gains: [f64; LINES],
    wanted: [f64; LINES],
    dull: [f64; LINES],
    cut: f64,
    spread: [DelayLine<2>; 2],
    level: f64,
    wanted_level: f64,
    smoothing: f64,
}

impl Reverb {
    fn new(rate: f64) -> Self {
        let frames = |ms: f64| (ms * 0.001 * rate).round() as usize;
        Self {
            lines: DelayLine::new(frames(LINE_MS[LINES - 1]) + 1),
            lengths: LINE_MS.map(frames),
            gains: [0.0; LINES],
            wanted: [0.0; LINES],
            dull: [0.0; LINES],
            cut: 1.0 - (-TAU * 7000.0 / rate).exp(),
            spread: SPREAD_MS.map(|ms| DelayLine::new(frames(ms))),
            level: 0.0,
            wanted_level: 0.0,
            smoothing: smoothing(rate, 0.02),
        }
    }

    fn clear(&mut self) {
        self.lines.clear();
        self.dull = [0.0; LINES];
        self.spread.iter_mut().for_each(DelayLine::clear);
    }

    /// Dies away by 60 dB in this many frames.
    fn last(&mut self, frames: f64) {
        self.wanted = self
            .lengths
            .map(|length| 10.0_f64.powf(-3.0 * length as f64 / frames.max(1.0)));
        // A long room gathers more sound. This keeps it as loud as a short one.
        let mean = self.wanted.iter().map(|g| g * g).sum::<f64>() / LINES as f64;
        self.wanted_level = 0.4 * (1.0 - mean).max(0.0).sqrt();
        if self.lines.is_empty() {
            self.gains = self.wanted;
            self.level = self.wanted_level;
        }
    }

    #[inline]
    fn run(&mut self, x: Frame) -> Frame {
        let mut x = x;
        for line in &mut self.spread {
            let old = line.read(line.longest()).map(f64::from);
            let kept: Frame = std::array::from_fn(|c| x[c] + old[c] * SPREAD);
            x = std::array::from_fn(|c| old[c] - kept[c] * SPREAD);
            line.push(kept.map(|s| s as f32));
        }
        let mut back = [0.0; LINES];
        for (lane, back) in back.iter_mut().enumerate() {
            let old = f64::from(self.lines.read(self.lengths[lane])[lane]);
            self.dull[lane] += (old - self.dull[lane]) * self.cut;
            self.gains[lane] += (self.wanted[lane] - self.gains[lane]) * self.smoothing;
            *back = self.dull[lane] * self.gains[lane];
        }
        self.level += (self.wanted_level - self.level) * self.smoothing;
        let shared = back.iter().sum::<f64>() * 2.0 / LINES as f64;
        self.lines.push(std::array::from_fn(|lane| {
            (x[lane % 2] + back[lane] - shared) as f32
        }));
        [
            (back[0] - back[2] + back[4] - back[6]) * self.level,
            (back[1] - back[3] + back[5] - back[7]) * self.level,
        ]
    }
}

#[derive(Debug)]
struct Flanger {
    line: DelayLine<2>,
    delay: f64,
    smoothing: f64,
    rate: f64,
}

impl Flanger {
    const SHORT_S: f64 = 0.0005;
    const LONG_S: f64 = 0.006;

    fn new(rate: f64) -> Self {
        Self {
            line: DelayLine::new((rate * 0.01) as usize),
            delay: rate * Self::SHORT_S,
            smoothing: smoothing(rate, 0.01),
            rate,
        }
    }

    #[inline]
    fn run(&mut self, x: Frame, send: f64, phase: f64) -> Frame {
        let wanted = self.rate * (Self::SHORT_S + (Self::LONG_S - Self::SHORT_S) * wave(phase));
        self.delay += (wanted - self.delay) * self.smoothing;
        let whole = self.delay.floor();
        let old = mix(
            self.line.read(whole as usize).map(f64::from),
            self.line.read(whole as usize + 1).map(f64::from),
            self.delay - whole,
        );
        self.line
            .push(std::array::from_fn(|c| (x[c] * send + old[c] * 0.5) as f32));
        std::array::from_fn(|c| (x[c] + old[c]) * 0.7)
    }
}

const STAGES: usize = 6;

#[derive(Debug)]
struct Phaser {
    /// The last input and output of each stage.
    stages: [(Frame, Frame); STAGES],
    back: Frame,
    sweep: f64,
    smoothing: f64,
    tuned: f64,
    until_tune: u32,
    rate: f64,
}

impl Phaser {
    fn new(rate: f64) -> Self {
        Self {
            stages: [([0.0; 2], [0.0; 2]); STAGES],
            back: [0.0; 2],
            sweep: 0.0,
            smoothing: smoothing(rate, 0.01),
            tuned: 0.0,
            until_tune: 0,
            rate,
        }
    }

    fn clear(&mut self) {
        self.stages = [([0.0; 2], [0.0; 2]); STAGES];
        self.back = [0.0; 2];
    }

    #[inline]
    fn run(&mut self, x: Frame, phase: f64) -> Frame {
        self.sweep += (wave(phase) - self.sweep) * self.smoothing;
        if self.until_tune == 0 {
            self.until_tune = CONTROL_FRAMES;
            let hz = 250.0 * 2.0_f64.powf(4.0 * self.sweep);
            let g = (PI * hz / self.rate).tan();
            self.tuned = (g - 1.0) / (g + 1.0);
        }
        self.until_tune -= 1;
        let mut y: Frame = std::array::from_fn(|c| x[c] + self.back[c] * 0.4);
        for (from, to) in &mut self.stages {
            let out = std::array::from_fn(|c| self.tuned * (y[c] - to[c]) + from[c]);
            *from = y;
            *to = out;
            y = out;
        }
        self.back = y;
        std::array::from_fn(|c| (x[c] + y[c]) * 0.7)
    }

    fn tidy(&mut self) {
        tidy(&mut self.back);
        for (from, to) in &mut self.stages {
            tidy(from);
            tidy(to);
        }
    }
}

#[derive(Debug)]
struct Crush {
    held: Frame,
    /// The next frame is held when this reaches 1.
    due: f64,
    step: f64,
    rate: f64,
}

impl Crush {
    #[inline]
    fn run(&mut self, x: Frame, phase: f64, amount: f64) -> Frame {
        self.due += self.step;
        if self.due >= 1.0 {
            self.due = self.due.fract();
            let depth = amount * (1.0 - phase);
            let steps = 2.0_f64.powf(11.0 - 8.0 * depth);
            self.held = x.map(|s| (s * steps).round() / steps);
            let hz = 12_000.0 * (1.0_f64 / 12.0).powf(depth);
            self.step = (hz / self.rate).min(1.0);
        }
        self.held
    }
}

#[derive(Debug)]
struct Gate {
    gain: f64,
    smoothing: f64,
}

impl Gate {
    #[inline]
    fn run(&mut self, x: Frame, phase: f64, amount: f64) -> Frame {
        let wanted = if phase < 0.5 { 1.0 } else { 1.0 - amount };
        self.gain += (wanted - self.gain) * self.smoothing;
        x.map(|s| s * self.gain)
    }
}

/// One effect unit on one channel.
#[derive(Debug)]
pub struct Fx {
    settings: FxSettings,
    /// What runs. Another kind has to wait until this one has faded out.
    kind: FxKind,
    rate: f64,
    beat: FxBeat,
    /// What an effect with a memory gets to hear.
    send: Ramp,
    /// How much of the effect comes through.
    wet: Ramp,
    amount: Ramp,
    /// Frames for which nothing rings any more.
    silent: usize,
    /// Off, and nothing rings: the sound passes untouched.
    asleep: bool,
    echo: Echo,
    reverb: Reverb,
    flanger: Flanger,
    phaser: Phaser,
    filter: SweepFilter,
    crush: Crush,
    gate: Gate,
}

impl Fx {
    pub fn new(sample_rate: u32) -> Self {
        let rate = f64::from(sample_rate.max(1));
        let fade = (rate * FADE_S) as u32;
        Self {
            settings: FxSettings {
                kind: FxKind::default(),
                on: false,
                beats: 1.0,
                amount: 0.5,
            },
            kind: FxKind::default(),
            rate,
            beat: FxBeat {
                at: 0.0,
                length: rate * FREE_BEAT_S,
            },
            send: Ramp::new(0.0, fade),
            wet: Ramp::new(0.0, fade),
            amount: Ramp::new(0.5, fade),
            silent: 0,
            asleep: true,
            echo: Echo::new(rate),
            reverb: Reverb::new(rate),
            flanger: Flanger::new(rate),
            phaser: Phaser::new(rate),
            filter: SweepFilter::new(sample_rate),
            crush: Crush {
                held: [0.0; 2],
                due: 1.0,
                step: 0.0,
                rate,
            },
            gate: Gate {
                gain: 1.0,
                smoothing: smoothing(rate, GATE_LEAD_S / 4.0),
            },
        }
    }

    pub fn set(&mut self, settings: FxSettings) {
        self.settings = settings;
    }

    /// Forgets all sound, for a kind that starts now.
    fn start(&mut self) {
        self.kind = self.settings.kind;
        self.silent = 0;
        self.echo.clear();
        self.reverb.clear();
        self.flanger.line.clear();
        self.phaser.clear();
        self.crush.due = 1.0;
        self.gate.gain = 1.0;
        self.filter.set(0.0);
        self.filter.settle();
        self.amount.set(self.settings.amount);
        self.amount.settle();
    }

    /// Runs the effect over a block. Without a `beat` it goes on at the last tempo.
    pub fn run(&mut self, block: &mut [[f32; 2]], beat: Option<FxBeat>) {
        if let Some(beat) = beat.filter(|b| b.at.is_finite() && b.length.is_finite()) {
            // From 20 to 1000 BPM; anything else is a slip of a hand, not a tempo.
            if (self.rate * 0.06..self.rate * 3.0).contains(&beat.length) {
                self.beat = beat;
            }
        }
        let beats = f64::from(self.settings.beats).clamp(1.0 / 32.0, 32.0);
        let period = self.beat.length * beats;
        let mut phase = (self.beat.at / beats).rem_euclid(1.0);
        self.beat.at += block.len() as f64 / self.beat.length;

        let on = self.settings.on;
        if self.asleep {
            if !on {
                return;
            }
            self.asleep = false;
            self.start();
        }
        if self.kind != self.settings.kind && self.wet.is_at(0.0) {
            self.start();
        }
        let leaving = self.kind != self.settings.kind;
        let rings = self.kind.rings();
        let level = |on: bool| if on { 1.0 } else { 0.0 };
        self.send.set(level(on && !leaving));
        self.wet.set(level(!leaving && (on || rings)));
        self.amount.set(self.settings.amount.clamp(0.0, 1.0));

        let step = 1.0 / period;
        let lead = GATE_LEAD_S * self.rate * step;
        let echo = self.echo.fit(period);
        if self.kind == FxKind::Reverb {
            self.reverb
                .last(period.clamp(self.rate * 0.2, self.rate * 12.0));
        }
        for frame in block.iter_mut() {
            let x = frame.map(f64::from);
            let send = f64::from(self.send.next_value());
            let wet = f64::from(self.wet.next_value());
            let amount = f64::from(self.amount.next_value());
            let y = if rings {
                let sent = x.map(|s| s * send);
                let ring = match self.kind {
                    FxKind::Reverb => self.reverb.run(sent),
                    _ => self.echo.run(sent, echo, 0.3 + 0.5 * amount),
                };
                if ring[0].abs().max(ring[1].abs()) > SILENT {
                    self.silent = 0;
                } else {
                    self.silent += 1;
                }
                std::array::from_fn(|c| x[c] + ring[c] * amount * wet)
            } else {
                let made = match self.kind {
                    FxKind::Flanger => mix(x, self.flanger.run(x, send, phase), amount),
                    FxKind::Phaser => mix(x, self.phaser.run(x, phase), amount),
                    FxKind::Filter => {
                        self.filter.set((-0.85 * amount * wave(phase)) as f32);
                        self.filter.run(x)
                    }
                    FxKind::Crush => {
                        let made = self.crush.run(x, phase, amount);
                        mix(x, made, (amount * 4.0).min(1.0))
                    }
                    _ => self.gate.run(x, (phase + lead).fract(), amount),
                };
                mix(x, made, wet)
            };
            *frame = y.map(|s| s as f32);
            phase += step;
            if phase >= 1.0 {
                phase -= 1.0;
            }
        }
        self.phaser.tidy();
        self.filter.tidy();
        tidy(&mut self.echo.high);
        tidy(&mut self.echo.low);
        let over = if rings {
            // An echo is silent between two repeats as well.
            self.silent > self.echo.line.longest()
        } else {
            self.wet.is_at(0.0) && !leaving
        };
        self.asleep = !on && self.send.is_at(0.0) && over;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::RATES;

    const RATE: u32 = 48_000;
    const BEAT: f64 = 24_000.0;

    fn settings(kind: FxKind, on: bool, beats: f32, amount: f32) -> FxSettings {
        FxSettings {
            kind,
            on,
            beats,
            amount,
        }
    }

    /// Plays `input` in blocks, with beat 0 at its start.
    fn play(
        fx: &mut Fx,
        frames: usize,
        from: usize,
        beat: f64,
        input: impl Fn(usize) -> f32,
    ) -> Vec<f32> {
        let mut out = Vec::with_capacity(frames);
        for start in (from..from + frames).step_by(256) {
            let mut block: Vec<[f32; 2]> = (start..(start + 256).min(from + frames))
                .map(|i| [input(i); 2])
                .collect();
            fx.run(
                &mut block,
                Some(FxBeat {
                    at: start as f64 / beat,
                    length: beat,
                }),
            );
            out.extend(block.iter().map(|f| f[0]));
        }
        out
    }

    fn noise(i: usize) -> f32 {
        let x = (i as u32).wrapping_mul(2_654_435_761).rotate_left(13) ^ 0x5bd1_e995;
        (x.wrapping_mul(1_597_334_677) >> 8) as f32 / 8_388_608.0 - 1.0
    }

    fn sine(i: usize) -> f32 {
        (i as f64 * 110.0 * TAU / f64::from(RATE)).sin() as f32 * 0.5
    }

    fn loudness(sound: &[f32]) -> f32 {
        (sound.iter().map(|s| s * s).sum::<f32>() / sound.len() as f32).sqrt()
    }

    #[test]
    fn off_or_turned_down_it_leaves_the_sound_alone() {
        for kind in FxKind::ALL {
            let mut fx = Fx::new(RATE);
            fx.set(settings(kind, false, 1.0, 1.0));
            let out = play(&mut fx, 5000, 0, BEAT, noise);
            assert!(out.iter().enumerate().all(|(i, &y)| y == noise(i)));
            fx.set(settings(kind, true, 1.0, 0.0));
            let out = play(&mut fx, 48_000, 0, BEAT, noise);
            for (i, y) in out.iter().enumerate() {
                assert!((y - noise(i)).abs() < 1e-5, "{kind:?} {i}");
            }
        }
    }

    #[test]
    fn every_kind_is_heard_stays_bounded_and_ends() {
        for rate in RATES {
            let second = rate as usize;
            let beat = f64::from(rate) / 2.0;
            for kind in FxKind::ALL {
                let mut fx = Fx::new(rate);
                fx.set(settings(kind, true, 1.0, 1.0));
                let out = play(&mut fx, second * 4, 0, beat, noise);
                let changed: Vec<f32> = out.iter().enumerate().map(|(i, y)| y - noise(i)).collect();
                assert!(loudness(&changed) > 0.1, "{kind:?} does nothing");
                let peak = out.iter().fold(0.0_f32, |a, s| a.max(s.abs()));
                assert!(peak < 6.0, "{kind:?} reaches {peak}");
                let level = loudness(&out) / loudness(&(0..second).map(noise).collect::<Vec<_>>());
                assert!((0.25..2.0).contains(&level), "{kind:?} is {level} as loud");
                fx.set(settings(kind, false, 1.0, 1.0));
                play(&mut fx, second * 30, 0, beat, |_| 0.0);
                assert!(fx.asleep, "{kind:?} goes on for ever");
            }
        }
    }

    #[test]
    fn echoes_come_on_the_beat_and_ring_on_after_it_is_turned_off() {
        let mut fx = Fx::new(RATE);
        fx.set(settings(FxKind::Echo, true, 0.5, 1.0));
        play(&mut fx, 4096, 0, BEAT, |_| 0.0);
        let click = |i: usize| if i == 0 { 1.0 } else { 0.0 };
        let mut out = play(&mut fx, 256, 0, BEAT, click);
        fx.set(settings(FxKind::Echo, false, 0.5, 1.0));
        out.extend(play(&mut fx, 40_000, 256, BEAT, click));
        assert_eq!(out[0], 1.0);
        assert!((out[12_000] - 1.0).abs() < 0.01, "{}", out[12_000]);
        assert!(out[1..12_000].iter().all(|&s| s == 0.0));
        let second = out[13_000..30_000]
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.total_cmp(b.1))
            .unwrap();
        assert!((second.0 + 13_000).abs_diff(24_000) <= 2, "{second:?}");
    }

    #[test]
    fn an_echo_too_long_for_its_memory_is_halved() {
        let echo = Echo::new(f64::from(RATE));
        assert_eq!(echo.fit(48_000.0 * 6.0), 48_000 * 3);
        assert_eq!(echo.fit(f64::INFINITY), 48_000 * 4);
    }

    #[test]
    fn the_gate_opens_on_the_beat() {
        let mut fx = Fx::new(RATE);
        fx.set(settings(FxKind::Gate, true, 0.5, 1.0));
        let out = play(&mut fx, 48_000, 0, BEAT, |_| 1.0);
        for step in 1..4 {
            let start = step * 12_000;
            assert!(out[start - 300] < 0.01);
            assert!(out[start] > 0.95);
            assert!(out[start + 5700] > 0.99);
            assert!(out[start + 6000] < 0.05);
            assert!(out[start + 6500] < 0.01);
        }
    }

    #[test]
    fn a_reverb_dies_away_in_the_given_time() {
        for beats in [1.0, 4.0] {
            let mut fx = Fx::new(RATE);
            fx.set(settings(FxKind::Reverb, true, beats, 1.0));
            play(&mut fx, 48_000 * 2, 0, BEAT, |i| {
                // Low sound, as the high end is meant to go sooner.
                sine(i * 3)
            });
            fx.set(settings(FxKind::Reverb, false, beats, 1.0));
            let out = play(&mut fx, 48_000 * 3, 0, BEAT, |_| 0.0);
            let half = (f64::from(beats) * BEAT / 2.0) as usize;
            let level = |at: usize| loudness(&out[at..at + 4800]);
            let fell = 20.0 * (level(1000) / level(1000 + half)).log10();
            assert!((22.0..42.0).contains(&fell), "{fell} dB in half of it");
        }
    }

    #[test]
    fn nothing_clicks_when_it_is_switched_or_the_tempo_moves() {
        // A sound without any high end: whatever is above 2 kHz afterwards is a click.
        let steepest = |out: &[f32]| {
            out.windows(3)
                .map(|w| (w[2] - 2.0 * w[1] + w[0]).abs())
                .fold(0.0, f32::max)
        };
        for kind in FxKind::ALL {
            if kind == FxKind::Crush {
                continue; // It is made of clicks.
            }
            let mut fx = Fx::new(RATE);
            let mut out = Vec::new();
            for turn in 0..40 {
                let other = if turn % 5 == 4 { FxKind::Echo } else { kind };
                let beats = [0.5, 0.25, 1.0][turn % 3];
                fx.set(settings(other, turn % 4 != 3, beats, 0.7));
                let beat = BEAT * (1.0 + 0.002 * (turn % 7) as f64);
                out.extend(play(&mut fx, 7168, turn * 7168, beat, sine));
            }
            let step = steepest(&out);
            assert!(step < 0.02, "{kind:?}: {step}");
        }
    }
}
