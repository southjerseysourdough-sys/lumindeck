//! Fixed-size mixer controls and level snapshots shared with the app.

use lumindeck_dsp::Ramp;
use lumindeck_dsp::eq::ThreeBand;
use lumindeck_dsp::filter::SweepFilter;
use lumindeck_dsp::fx::{Fx, FxBeat, FxKind, FxSettings};
use lumindeck_dsp::limiter::Limiter;
use serde::{Deserialize, Serialize};

use crate::renderer::MAX_DECKS;
use crate::state::SeqLock;

const SMOOTH_FRAMES: u32 = 96;
/// Effect units. Each can work on any deck.
pub const FX_UNITS: usize = 2;
/// The shortest effect, in beats.
const FX_MIN_BEATS: f32 = 0.125;
/// EQ knob range. The bottom stop is fully off, like an isolator.
const EQ_MIN_DB: f32 = -26.0;
const EQ_MAX_DB: f32 = 6.0;
/// The master never leaves the engine louder than this (-0.5 dBFS).
const CEILING: f32 = 0.944_060_9;

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Curve {
    #[default]
    Blend,
    Cut,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Side {
    A,
    Thru,
    B,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Band {
    Low,
    Mid,
    High,
}

/// One value per EQ band.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
pub struct Bands<T> {
    pub low: T,
    pub mid: T,
    pub high: T,
}

impl<T> Bands<T> {
    fn get(self, band: Band) -> T {
        match band {
            Band::Low => self.low,
            Band::Mid => self.mid,
            Band::High => self.high,
        }
    }

    fn get_mut(&mut self, band: Band) -> &mut T {
        match band {
            Band::Low => &mut self.low,
            Band::Mid => &mut self.mid,
            Band::High => &mut self.high,
        }
    }
}

/// Where the headphone sound goes.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PhonesOutput {
    #[default]
    Off,
    /// Master in mono on the left output, headphones in mono on the right. For a stereo device
    /// with a splitter cable.
    Split,
    /// Outputs 3 and 4 of a device that has them. Never chosen automatically: on a surround device
    /// these are the centre speaker and the subwoofer.
    Outputs34,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhonesSnapshot {
    pub output: PhonesOutput,
    /// 0 plays only the cued channels, 1 only the master, both in full at 0.5.
    pub mix: f32,
    pub level_db: f32,
}

impl Default for PhonesSnapshot {
    fn default() -> Self {
        Self {
            output: PhonesOutput::Off,
            mix: 0.0,
            // Headphones are close to the ears: start well below full level.
            level_db: -12.0,
        }
    }
}

/// An effect unit. It comes after the faders, so an echo rings on when the channel is cut.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FxSnapshot {
    pub kind: FxKind,
    pub on: bool,
    pub beats: f32,
    /// From 0 (nothing) to 1.
    pub amount: f32,
    /// The decks it works on.
    pub decks: [bool; MAX_DECKS],
}

impl FxSnapshot {
    fn settings(&self, deck: usize) -> FxSettings {
        FxSettings {
            kind: self.kind,
            on: self.on && self.decks.get(deck).copied().unwrap_or(false),
            beats: self.beats,
            amount: self.amount,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum MixerControl {
    Crossfader {
        position: f32,
    },
    Curve {
        curve: Curve,
    },
    Trim {
        deck: usize,
        db: f32,
    },
    Fader {
        deck: usize,
        level: f32,
    },
    Assignment {
        deck: usize,
        side: Side,
    },
    Eq {
        deck: usize,
        band: Band,
        db: f32,
    },
    Kill {
        deck: usize,
        band: Band,
        on: bool,
    },
    Filter {
        deck: usize,
        position: f32,
    },
    Master {
        db: f32,
    },
    /// Sends the channel to the headphones, before its fader.
    Cue {
        deck: usize,
        on: bool,
    },
    PhonesOutput {
        output: PhonesOutput,
    },
    PhonesMix {
        mix: f32,
    },
    PhonesLevel {
        db: f32,
    },
    /// Another kind of effect. A length that is too long for it is shortened.
    FxKind {
        unit: usize,
        kind: FxKind,
    },
    FxOn {
        unit: usize,
        on: bool,
    },
    FxBeats {
        unit: usize,
        beats: f32,
    },
    FxAmount {
        unit: usize,
        amount: f32,
    },
    FxDeck {
        unit: usize,
        deck: usize,
        on: bool,
    },
}

impl MixerControl {
    pub fn deck(self) -> Option<usize> {
        match self {
            Self::Trim { deck, .. }
            | Self::Fader { deck, .. }
            | Self::Assignment { deck, .. }
            | Self::Eq { deck, .. }
            | Self::Kill { deck, .. }
            | Self::Filter { deck, .. }
            | Self::Cue { deck, .. }
            | Self::FxDeck { deck, .. } => Some(deck),
            Self::Crossfader { .. }
            | Self::Curve { .. }
            | Self::Master { .. }
            | Self::PhonesOutput { .. }
            | Self::PhonesMix { .. }
            | Self::PhonesLevel { .. }
            | Self::FxKind { .. }
            | Self::FxOn { .. }
            | Self::FxBeats { .. }
            | Self::FxAmount { .. } => None,
        }
    }

    pub fn fx_unit(self) -> Option<usize> {
        match self {
            Self::FxKind { unit, .. }
            | Self::FxOn { unit, .. }
            | Self::FxBeats { unit, .. }
            | Self::FxAmount { unit, .. }
            | Self::FxDeck { unit, .. } => Some(unit),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelSnapshot {
    pub trim_db: f32,
    pub fader: f32,
    pub side: Side,
    pub eq_db: Bands<f32>,
    pub kills: Bands<bool>,
    /// -1 is low pass closed, 0 off, 1 high pass fully up.
    pub filter: f32,
    /// The channel is heard in the headphones.
    pub cue: bool,
    /// Linear peak after the channel fader, before the crossfader.
    pub peak: f32,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MixerSnapshot {
    pub crossfader: f32,
    pub curve: Curve,
    pub master_db: f32,
    pub master_peak: f32,
    /// How far the limiter is pulling the master down, in dB (0 when idle).
    pub limiter_db: f32,
    pub phones: PhonesSnapshot,
    pub fx: [FxSnapshot; FX_UNITS],
    pub channels: [ChannelSnapshot; MAX_DECKS],
}

impl MixerSnapshot {
    /// The changes that set a fresh mixer to this state.
    pub fn controls(&self) -> Vec<MixerControl> {
        let mut controls = vec![
            MixerControl::Master { db: self.master_db },
            MixerControl::Curve { curve: self.curve },
            MixerControl::Crossfader {
                position: self.crossfader,
            },
            MixerControl::PhonesOutput {
                output: self.phones.output,
            },
            MixerControl::PhonesMix {
                mix: self.phones.mix,
            },
            MixerControl::PhonesLevel {
                db: self.phones.level_db,
            },
        ];
        for (unit, fx) in self.fx.iter().enumerate() {
            controls.extend([
                MixerControl::FxKind {
                    unit,
                    kind: fx.kind,
                },
                MixerControl::FxBeats {
                    unit,
                    beats: fx.beats,
                },
                MixerControl::FxAmount {
                    unit,
                    amount: fx.amount,
                },
                MixerControl::FxOn { unit, on: fx.on },
            ]);
            for (deck, &on) in fx.decks.iter().enumerate() {
                controls.push(MixerControl::FxDeck { unit, deck, on });
            }
        }
        for (deck, c) in self.channels.iter().enumerate() {
            controls.extend([
                MixerControl::Trim {
                    deck,
                    db: c.trim_db,
                },
                MixerControl::Fader {
                    deck,
                    level: c.fader,
                },
                MixerControl::Assignment { deck, side: c.side },
                MixerControl::Filter {
                    deck,
                    position: c.filter,
                },
                MixerControl::Cue { deck, on: c.cue },
            ]);
            for band in [Band::Low, Band::Mid, Band::High] {
                controls.push(MixerControl::Eq {
                    deck,
                    band,
                    db: c.eq_db.get(band),
                });
                controls.push(MixerControl::Kill {
                    deck,
                    band,
                    on: c.kills.get(band),
                });
            }
        }
        controls
    }
}

impl Default for MixerSnapshot {
    fn default() -> Self {
        Self {
            crossfader: 0.0,
            curve: Curve::Blend,
            master_db: 0.0,
            master_peak: 0.0,
            limiter_db: 0.0,
            phones: PhonesSnapshot::default(),
            fx: std::array::from_fn(|unit| FxSnapshot {
                kind: if unit == 0 {
                    FxKind::Echo
                } else {
                    FxKind::Reverb
                },
                on: false,
                beats: if unit == 0 { 0.5 } else { 4.0 },
                amount: 0.5,
                decks: std::array::from_fn(|deck| deck == unit),
            }),
            channels: std::array::from_fn(|deck| ChannelSnapshot {
                trim_db: 0.0,
                fader: 1.0,
                side: match deck {
                    0 => Side::A,
                    1 => Side::B,
                    _ => Side::Thru,
                },
                eq_db: Bands::default(),
                kills: Bands::default(),
                filter: 0.0,
                cue: false,
                peak: 0.0,
            }),
        }
    }
}

const MASTER_WORDS: usize = 8;
const CHANNEL_WORDS: usize = 9;
const FX_WORDS: usize = 4;
const MIXER_WORDS: usize = MASTER_WORDS + FX_UNITS * FX_WORDS + MAX_DECKS * CHANNEL_WORDS;

#[derive(Debug, Default)]
pub(crate) struct MixerState(SeqLock<MIXER_WORDS>);

impl MixerState {
    pub(crate) fn publish(&self, s: MixerSnapshot) {
        let mut words = [0; MIXER_WORDS];
        let (master, channels) = words.split_at_mut(MASTER_WORDS);
        master.copy_from_slice(&[
            pack(s.crossfader),
            s.curve as u64,
            pack(s.master_db),
            pack(s.master_peak),
            pack(s.limiter_db),
            s.phones.output as u64,
            pack(s.phones.mix),
            pack(s.phones.level_db),
        ]);
        let (fx, channels) = channels.split_at_mut(FX_UNITS * FX_WORDS);
        for (words, fx) in fx.as_chunks_mut::<FX_WORDS>().0.iter_mut().zip(s.fx) {
            let decks = fx
                .decks
                .iter()
                .rev()
                .fold(0, |bits, &on| (bits << 1) | u64::from(on));
            *words = [
                fx.kind as u64,
                u64::from(fx.on) | (decks << 1),
                pack(fx.beats),
                pack(fx.amount),
            ];
        }
        let channels = channels.as_chunks_mut::<CHANNEL_WORDS>().0;
        for (words, channel) in channels.iter_mut().zip(s.channels) {
            let kills = channel.kills;
            *words = [
                pack(channel.trim_db),
                pack(channel.fader),
                channel.side as u64,
                pack(channel.peak),
                pack(channel.eq_db.low),
                pack(channel.eq_db.mid),
                pack(channel.eq_db.high),
                u64::from(kills.low)
                    | (u64::from(kills.mid) << 1)
                    | (u64::from(kills.high) << 2)
                    | (u64::from(channel.cue) << 3),
                pack(channel.filter),
            ];
        }
        self.0.write(&words);
    }

    pub(crate) fn snapshot(&self) -> MixerSnapshot {
        let words = self.0.read();
        let (master, channels) = words.split_at(MASTER_WORDS);
        let (fx, channels) = channels.split_at(FX_UNITS * FX_WORDS);
        let fx = fx.as_chunks::<FX_WORDS>().0;
        let channels = channels.as_chunks::<CHANNEL_WORDS>().0;
        MixerSnapshot {
            crossfader: unpack(master[0]),
            curve: if master[1] == Curve::Cut as u64 {
                Curve::Cut
            } else {
                Curve::Blend
            },
            master_db: unpack(master[2]),
            master_peak: unpack(master[3]),
            limiter_db: unpack(master[4]),
            phones: PhonesSnapshot {
                output: match master[5] {
                    n if n == PhonesOutput::Split as u64 => PhonesOutput::Split,
                    n if n == PhonesOutput::Outputs34 as u64 => PhonesOutput::Outputs34,
                    _ => PhonesOutput::Off,
                },
                mix: unpack(master[6]),
                level_db: unpack(master[7]),
            },
            fx: std::array::from_fn(|unit| {
                let [kind, flags, beats, amount] = fx[unit];
                FxSnapshot {
                    kind: FxKind::ALL
                        .into_iter()
                        .find(|&k| k as u64 == kind)
                        .unwrap_or_default(),
                    on: flags & 1 != 0,
                    beats: unpack(beats),
                    amount: unpack(amount),
                    decks: std::array::from_fn(|deck| flags & (2 << deck) != 0),
                }
            }),
            channels: std::array::from_fn(|deck| {
                let [trim, fader, side, peak, low, mid, high, flags, filter] = channels[deck];
                ChannelSnapshot {
                    trim_db: unpack(trim),
                    fader: unpack(fader),
                    side: match side {
                        n if n == Side::A as u64 => Side::A,
                        n if n == Side::B as u64 => Side::B,
                        _ => Side::Thru,
                    },
                    eq_db: Bands {
                        low: unpack(low),
                        mid: unpack(mid),
                        high: unpack(high),
                    },
                    kills: Bands {
                        low: flags & 1 != 0,
                        mid: flags & 2 != 0,
                        high: flags & 4 != 0,
                    },
                    cue: flags & 8 != 0,
                    filter: unpack(filter),
                    peak: unpack(peak),
                }
            }),
        }
    }
}

fn pack(value: f32) -> u64 {
    u64::from(value.to_bits())
}

fn unpack(word: u64) -> f32 {
    f32::from_bits(word as u32)
}

fn db_gain(db: f32) -> f32 {
    10.0_f32.powf(db / 20.0)
}

fn eq_gain(db: f32, killed: bool) -> f32 {
    if killed || db <= EQ_MIN_DB {
        0.0
    } else {
        db_gain(db)
    }
}

fn crossfade(position: f32, curve: Curve) -> [f32; 2] {
    // Preserve exact silence for the muted side at either stop.
    if position <= -1.0 {
        return [1.0, 0.0];
    }
    if position >= 1.0 {
        return [0.0, 1.0];
    }
    let travel = (position + 1.0) * 0.5;
    match curve {
        Curve::Blend => {
            let (b, a) = (travel * std::f32::consts::FRAC_PI_2).sin_cos();
            [a, b]
        }
        Curve::Cut => {
            const CUT_IN: f32 = 0.08;
            [
                ((1.0 - travel) / CUT_IN).min(1.0),
                (travel / CUT_IN).min(1.0),
            ]
        }
    }
}

fn routed_gain(side: Side, [a, b]: [f32; 2]) -> f32 {
    match side {
        Side::A => a,
        Side::Thru => 1.0,
        Side::B => b,
    }
}

#[derive(Debug)]
pub(crate) struct Channel {
    state: ChannelSnapshot,
    eq: ThreeBand,
    filter: SweepFilter,
    level: Ramp,
    cross: Ramp,
    cue: Ramp,
    fx: [Fx; FX_UNITS],
}

impl Channel {
    fn update_level(&mut self) {
        self.level
            .set(db_gain(self.state.trim_db) * self.state.fader);
        self.cue.set(if self.state.cue {
            db_gain(self.state.trim_db)
        } else {
            0.0
        });
    }

    fn update_eq(&mut self) {
        let ChannelSnapshot { eq_db, kills, .. } = self.state;
        self.eq.set_gain(0, eq_gain(eq_db.low, kills.low));
        self.eq.set_gain(1, eq_gain(eq_db.mid, kills.mid));
        self.eq.set_gain(2, eq_gain(eq_db.high, kills.high));
    }

    /// Finishes every control move at once, while the channel is silent.
    pub(crate) fn settle(&mut self) {
        self.eq.settle();
        self.filter.settle();
        self.level.settle();
        self.cross.settle();
        self.cue.settle();
    }

    /// Sends the finished sound of the channel through the effect units, one after the other.
    pub(crate) fn effects(&mut self, block: &mut [[f32; 2]], beat: Option<FxBeat>) {
        for fx in &mut self.fx {
            fx.run(block, beat);
        }
    }

    /// Mixes one frame into the master and the headphones. `transport` is the deck's own fade; it comes after the EQ and filter
    /// so their tails fade with it and nothing is left ringing when the deck stops.
    #[inline]
    pub(crate) fn add(
        &mut self,
        out: &mut [f32; 2],
        phones: &mut [f32; 2],
        sample: [f32; 2],
        transport: f32,
    ) {
        let shaped = self.filter.run(self.eq.run(sample.map(f64::from)));
        let cue = transport * self.cue.next_value();
        phones[0] += shaped[0] as f32 * cue;
        phones[1] += shaped[1] as f32 * cue;
        let gain = transport * self.level.next_value();
        let [left, right] = shaped.map(|s| s as f32 * gain);
        self.state.peak = self.state.peak.max(left.abs()).max(right.abs());
        let cross = self.cross.next_value();
        out[0] += left * cross;
        out[1] += right * cross;
    }
}

#[derive(Debug)]
pub(crate) struct Mixer {
    pub(crate) channels: [Channel; MAX_DECKS],
    crossfader: f32,
    curve: Curve,
    master_db: f32,
    master: Ramp,
    master_peak: f32,
    limiter: Limiter,
    limiter_db: f32,
    phones: Phones,
    fx: [FxSnapshot; FX_UNITS],
}

/// The headphone side of the mixer: cued channels and the master blended, then limited with the
/// same delay as the master so both stay in time.
#[derive(Debug)]
struct Phones {
    state: PhonesSnapshot,
    cue: Ramp,
    program: Ramp,
    /// 1 while the main outputs carry master left and headphones right.
    split: Ramp,
    /// 1 while outputs 3 and 4 carry the headphones.
    pair: Ramp,
    limiter: Limiter,
}

impl Phones {
    fn new(sample_rate: u32) -> Self {
        let ramp = || Ramp::new(0.0, SMOOTH_FRAMES);
        let mut phones = Self {
            state: PhonesSnapshot::default(),
            cue: ramp(),
            program: ramp(),
            split: ramp(),
            pair: ramp(),
            limiter: Limiter::new(sample_rate, CEILING),
        };
        phones.update();
        phones.cue.settle();
        phones.program.settle();
        phones
    }

    fn update(&mut self) {
        let PhonesSnapshot {
            output,
            mix,
            level_db,
        } = self.state;
        let level = db_gain(level_db);
        self.cue.set(level * (2.0 * (1.0 - mix)).min(1.0));
        self.program.set(level * (2.0 * mix).min(1.0));
        let on = |wanted| if output == wanted { 1.0 } else { 0.0 };
        self.split.set(on(PhonesOutput::Split));
        self.pair.set(on(PhonesOutput::Outputs34));
    }

    /// Turns one frame of cued channels in `phones` into what outputs 3 and 4 play, and puts the
    /// split pair in `main` when asked. `program` is the mix before the master knob, so turning
    /// the room down leaves the headphones alone.
    #[inline]
    fn finish(&mut self, phones: &mut [f32; 2], program: [f32; 2], main: &mut [f32; 2]) {
        let (cue, level) = (self.cue.next_value(), self.program.next_value());
        let heard = std::array::from_fn(|c| phones[c] * cue + program[c] * level);
        let (heard, _) = self.limiter.run(heard);
        let split = self.split.next_value();
        if split > 0.0 {
            let mono = |frame: [f32; 2]| (frame[0] + frame[1]) * 0.5;
            let pair = [mono(*main), mono(heard)];
            *main = std::array::from_fn(|c| main[c] + (pair[c] - main[c]) * split);
        }
        let pair = self.pair.next_value();
        *phones = heard.map(|s| s * pair);
    }
}

impl Mixer {
    pub(crate) fn new(sample_rate: u32) -> Self {
        let snapshot = MixerSnapshot::default();
        let weights = crossfade(snapshot.crossfader, snapshot.curve);
        let mut mixer = Self {
            channels: snapshot.channels.map(|state| Channel {
                eq: ThreeBand::new(sample_rate),
                filter: SweepFilter::new(sample_rate),
                level: Ramp::new(1.0, SMOOTH_FRAMES),
                cross: Ramp::new(routed_gain(state.side, weights), SMOOTH_FRAMES),
                cue: Ramp::new(0.0, SMOOTH_FRAMES),
                fx: std::array::from_fn(|_| Fx::new(sample_rate)),
                state,
            }),
            crossfader: snapshot.crossfader,
            curve: snapshot.curve,
            master_db: snapshot.master_db,
            master: Ramp::new(1.0, SMOOTH_FRAMES),
            master_peak: 0.0,
            limiter: Limiter::new(sample_rate, CEILING),
            limiter_db: 0.0,
            phones: Phones::new(sample_rate),
            fx: snapshot.fx,
        };
        for unit in 0..FX_UNITS {
            mixer.update_fx(unit);
        }
        mixer
    }

    fn update_fx(&mut self, unit: usize) {
        let Some(state) = self.fx.get(unit) else {
            return;
        };
        for (deck, channel) in self.channels.iter_mut().enumerate() {
            if let Some(fx) = channel.fx.get_mut(unit) {
                fx.set(state.settings(deck));
            }
        }
    }

    fn change_fx(&mut self, unit: usize, change: impl FnOnce(&mut FxSnapshot)) {
        if let Some(state) = self.fx.get_mut(unit) {
            change(state);
            state.beats = state.beats.clamp(FX_MIN_BEATS, state.kind.longest());
            self.update_fx(unit);
        }
    }

    /// Frames the limiter's look-ahead adds between a deck and the output.
    pub(crate) fn latency_frames(&self) -> usize {
        self.limiter.latency_frames()
    }

    fn route(&mut self) {
        let weights = crossfade(self.crossfader, self.curve);
        for channel in &mut self.channels {
            channel.cross.set(routed_gain(channel.state.side, weights));
        }
    }

    pub(crate) fn apply(&mut self, change: MixerControl) {
        match change {
            MixerControl::Crossfader { position } if position.is_finite() => {
                self.crossfader = position.clamp(-1.0, 1.0);
                self.route();
            }
            MixerControl::Curve { curve } => {
                self.curve = curve;
                self.route();
            }
            MixerControl::Trim { deck, db } if db.is_finite() => {
                if let Some(channel) = self.channels.get_mut(deck) {
                    channel.state.trim_db = db.clamp(-12.0, 12.0);
                    channel.update_level();
                }
            }
            MixerControl::Fader { deck, level } if level.is_finite() => {
                if let Some(channel) = self.channels.get_mut(deck) {
                    channel.state.fader = level.clamp(0.0, 1.0);
                    channel.update_level();
                }
            }
            MixerControl::Assignment { deck, side } => {
                if let Some(channel) = self.channels.get_mut(deck) {
                    channel.state.side = side;
                    let weights = crossfade(self.crossfader, self.curve);
                    channel.cross.set(routed_gain(side, weights));
                }
            }
            MixerControl::Eq { deck, band, db } if db.is_finite() => {
                if let Some(channel) = self.channels.get_mut(deck) {
                    *channel.state.eq_db.get_mut(band) = db.clamp(EQ_MIN_DB, EQ_MAX_DB);
                    channel.update_eq();
                }
            }
            MixerControl::Kill { deck, band, on } => {
                if let Some(channel) = self.channels.get_mut(deck) {
                    *channel.state.kills.get_mut(band) = on;
                    channel.update_eq();
                }
            }
            MixerControl::Filter { deck, position } if position.is_finite() => {
                if let Some(channel) = self.channels.get_mut(deck) {
                    channel.state.filter = position.clamp(-1.0, 1.0);
                    channel.filter.set(channel.state.filter);
                }
            }
            MixerControl::Master { db } if db.is_finite() => {
                self.master_db = db.clamp(-60.0, 0.0);
                self.master.set(db_gain(self.master_db));
            }
            MixerControl::Cue { deck, on } => {
                if let Some(channel) = self.channels.get_mut(deck) {
                    channel.state.cue = on;
                    channel.update_level();
                }
            }
            MixerControl::PhonesOutput { output } => {
                self.phones.state.output = output;
                self.phones.update();
            }
            MixerControl::PhonesMix { mix } if mix.is_finite() => {
                self.phones.state.mix = mix.clamp(0.0, 1.0);
                self.phones.update();
            }
            MixerControl::PhonesLevel { db } if db.is_finite() => {
                self.phones.state.level_db = db.clamp(-60.0, 0.0);
                self.phones.update();
            }
            MixerControl::FxKind { unit, kind } => self.change_fx(unit, |fx| fx.kind = kind),
            MixerControl::FxOn { unit, on } => self.change_fx(unit, |fx| fx.on = on),
            MixerControl::FxBeats { unit, beats } if beats.is_finite() => {
                self.change_fx(unit, |fx| fx.beats = beats);
            }
            MixerControl::FxAmount { unit, amount } if amount.is_finite() => {
                self.change_fx(unit, |fx| fx.amount = amount.clamp(0.0, 1.0));
            }
            MixerControl::FxDeck { unit, deck, on } => self.change_fx(unit, |fx| {
                if let Some(slot) = fx.decks.get_mut(deck) {
                    *slot = on;
                }
            }),
            _ => {}
        }
    }

    pub(crate) fn decay_peaks(&mut self, frames: usize, sample_rate: u32) {
        let decay = (-(frames as f32) / (sample_rate.max(1) as f32 * 0.18)).exp();
        for channel in &mut self.channels {
            channel.state.peak *= decay;
        }
        self.master_peak *= decay;
        self.limiter_db *= decay;
        if self.limiter_db < 0.01 {
            self.limiter_db = 0.0;
        }
    }

    /// Turns the summed channels in `out` into the main outputs, and the cued channels in `phones`
    /// into outputs 3 and 4. `master` gets what the room hears, which the main outputs do not have
    /// while they are shared with the headphones.
    pub(crate) fn finish(
        &mut self,
        out: &mut [[f32; 2]],
        phones: &mut [[f32; 2]],
        master: &mut [[f32; 2]],
    ) {
        let mut lowest = 1.0_f32;
        for ((frame, phones), master) in out.iter_mut().zip(phones).zip(master) {
            let level = self.master.next_value();
            let program = *frame;
            let (limited, gain) = self.limiter.run(program.map(|s| s * level));
            *frame = limited;
            *master = limited;
            self.phones.finish(phones, program, frame);
            lowest = lowest.min(gain);
            self.master_peak = self.master_peak.max(limited[0].abs()).max(limited[1].abs());
        }
        self.limiter_db = self.limiter_db.max(-20.0 * lowest.max(1e-6).log10());
        for channel in &mut self.channels {
            channel.eq.tidy();
            channel.filter.tidy();
        }
    }

    pub(crate) fn snapshot(&self) -> MixerSnapshot {
        MixerSnapshot {
            crossfader: self.crossfader,
            curve: self.curve,
            master_db: self.master_db,
            master_peak: self.master_peak,
            limiter_db: self.limiter_db,
            phones: self.phones.state,
            fx: self.fx,
            channels: std::array::from_fn(|deck| self.channels[deck].state),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blend_has_constant_power_and_cut_opens_near_the_endpoints() {
        for position in [-1.0, -0.5, 0.0, 0.5, 1.0] {
            let [a, b] = crossfade(position, Curve::Blend);
            assert!((a * a + b * b - 1.0).abs() < 1e-6);
        }
        assert_eq!(crossfade(-1.0, Curve::Cut), [1.0, 0.0]);
        assert_eq!(crossfade(1.0, Curve::Cut), [0.0, 1.0]);
        assert_eq!(crossfade(-0.8, Curve::Cut), [1.0, 1.0]);
        assert_eq!(crossfade(0.8, Curve::Cut), [1.0, 1.0]);
    }

    #[test]
    fn controls_rebuild_the_same_mixer() {
        let mut mixer = Mixer::new(48_000);
        for change in [
            MixerControl::Master { db: -9.0 },
            MixerControl::Curve { curve: Curve::Cut },
            MixerControl::Crossfader { position: 0.25 },
            MixerControl::Trim { deck: 0, db: 3.0 },
            MixerControl::Fader {
                deck: 1,
                level: 0.4,
            },
            MixerControl::Assignment {
                deck: 1,
                side: Side::Thru,
            },
            MixerControl::Eq {
                deck: 0,
                band: Band::Mid,
                db: -7.0,
            },
            MixerControl::Kill {
                deck: 1,
                band: Band::Low,
                on: true,
            },
            MixerControl::Filter {
                deck: 0,
                position: -0.5,
            },
            MixerControl::Cue { deck: 1, on: true },
            MixerControl::PhonesOutput {
                output: PhonesOutput::Split,
            },
            MixerControl::PhonesMix { mix: 0.3 },
            MixerControl::PhonesLevel { db: -20.0 },
            MixerControl::FxBeats {
                unit: 0,
                beats: 16.0,
            },
            MixerControl::FxKind {
                unit: 1,
                kind: FxKind::Gate,
            },
            MixerControl::FxBeats {
                unit: 1,
                beats: 0.25,
            },
            MixerControl::FxAmount {
                unit: 1,
                amount: 0.9,
            },
            MixerControl::FxOn { unit: 1, on: true },
            MixerControl::FxDeck {
                unit: 1,
                deck: 0,
                on: true,
            },
        ] {
            mixer.apply(change);
        }
        let before = mixer.snapshot();
        assert_eq!(before.fx[0].beats, 4.0, "no longer than an echo can be");
        assert_eq!(before.fx[1].decks, [true, true, false, false]);
        let state = MixerState::default();
        state.publish(before);
        assert_eq!(format!("{before:?}"), format!("{:?}", state.snapshot()));
        let mut restored = Mixer::new(48_000);
        for change in before.controls() {
            restored.apply(change);
        }
        assert_eq!(format!("{before:?}"), format!("{:?}", restored.snapshot()));
    }
}
