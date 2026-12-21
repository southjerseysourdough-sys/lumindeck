//! Fixed-size mixer controls and level snapshots shared with the app.

use serde::{Deserialize, Serialize};

use crate::renderer::MAX_DECKS;
use crate::state::SeqLock;

const SMOOTH_FRAMES: u32 = 96;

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

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum MixerControl {
    Crossfader { position: f32 },
    Curve { curve: Curve },
    Trim { deck: usize, db: f32 },
    Fader { deck: usize, level: f32 },
    Assignment { deck: usize, side: Side },
    Master { db: f32 },
}

impl MixerControl {
    pub fn deck(self) -> Option<usize> {
        match self {
            Self::Trim { deck, .. } | Self::Fader { deck, .. } | Self::Assignment { deck, .. } => {
                Some(deck)
            }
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
    pub channels: [ChannelSnapshot; MAX_DECKS],
}

impl Default for MixerSnapshot {
    fn default() -> Self {
        Self {
            crossfader: 0.0,
            curve: Curve::Blend,
            master_db: 0.0,
            master_peak: 0.0,
            channels: std::array::from_fn(|deck| ChannelSnapshot {
                trim_db: 0.0,
                fader: 1.0,
                side: match deck {
                    0 => Side::A,
                    1 => Side::B,
                    _ => Side::Thru,
                },
                peak: 0.0,
            }),
        }
    }
}

const MIXER_WORDS: usize = 4 + MAX_DECKS * 4;

#[derive(Debug, Default)]
pub(crate) struct MixerState(SeqLock<MIXER_WORDS>);

impl MixerState {
    pub(crate) fn publish(&self, s: MixerSnapshot) {
        let mut words = [0; MIXER_WORDS];
        let (master, channels) = words.split_at_mut(4);
        master.copy_from_slice(&[
            pack(s.crossfader),
            s.curve as u64,
            pack(s.master_db),
            pack(s.master_peak),
        ]);
        for (words, channel) in channels.as_chunks_mut::<4>().0.iter_mut().zip(s.channels) {
            *words = [
                pack(channel.trim_db),
                pack(channel.fader),
                channel.side as u64,
                pack(channel.peak),
            ];
        }
        self.0.write(&words);
    }

    pub(crate) fn snapshot(&self) -> MixerSnapshot {
        let words = self.0.read();
        let (master, channels) = words.split_at(4);
        let channels = channels.as_chunks::<4>().0;
        MixerSnapshot {
            crossfader: unpack(master[0]),
            curve: if master[1] == Curve::Cut as u64 {
                Curve::Cut
            } else {
                Curve::Blend
            },
            master_db: unpack(master[2]),
            master_peak: unpack(master[3]),
            channels: std::array::from_fn(|deck| {
                let [trim, fader, side, peak] = channels[deck];
                ChannelSnapshot {
                    trim_db: unpack(trim),
                    fader: unpack(fader),
                    side: match side {
                        n if n == Side::A as u64 => Side::A,
                        n if n == Side::B as u64 => Side::B,
                        _ => Side::Thru,
                    },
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

#[derive(Debug)]
struct GainRamp {
    gain: f32,
    target: f32,
    step: f32,
    remaining: u32,
}

impl GainRamp {
    fn new(gain: f32) -> Self {
        Self {
            gain,
            target: gain,
            step: 0.0,
            remaining: 0,
        }
    }

    fn set(&mut self, target: f32) {
        if target != self.target {
            self.target = target;
            self.step = (target - self.gain) / SMOOTH_FRAMES as f32;
            self.remaining = SMOOTH_FRAMES;
        }
    }

    fn settle(&mut self) {
        self.gain = self.target;
        self.remaining = 0;
    }

    #[inline]
    fn next(&mut self) -> f32 {
        let gain = self.gain;
        if self.remaining > 0 {
            self.remaining -= 1;
            self.gain += self.step;
            if self.remaining == 0 {
                self.gain = self.target;
            }
        }
        gain
    }
}

fn db_gain(db: f32) -> f32 {
    10.0_f32.powf(db / 20.0)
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
    level: GainRamp,
    cross: GainRamp,
}

impl Channel {
    fn update_level(&mut self) {
        self.level
            .set(db_gain(self.state.trim_db) * self.state.fader);
    }

    pub(crate) fn settle(&mut self) {
        self.level.settle();
        self.cross.settle();
    }

    #[inline]
    pub(crate) fn add(&mut self, out: &mut [f32; 2], [left, right]: [f32; 2], transport: f32) {
        let gain = transport * self.level.next();
        let left = left * gain;
        let right = right * gain;
        self.state.peak = self.state.peak.max(left.abs()).max(right.abs());
        let cross = self.cross.next();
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
    master: GainRamp,
    master_peak: f32,
}

impl Default for Mixer {
    fn default() -> Self {
        let snapshot = MixerSnapshot::default();
        let weights = crossfade(snapshot.crossfader, snapshot.curve);
        Self {
            channels: snapshot.channels.map(|state| Channel {
                level: GainRamp::new(1.0),
                cross: GainRamp::new(routed_gain(state.side, weights)),
                state,
            }),
            crossfader: snapshot.crossfader,
            curve: snapshot.curve,
            master_db: snapshot.master_db,
            master: GainRamp::new(1.0),
            master_peak: 0.0,
        }
    }
}

impl Mixer {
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
            MixerControl::Master { db } if db.is_finite() => {
                self.master_db = db.clamp(-60.0, 0.0);
                self.master.set(db_gain(self.master_db));
            }
            _ => {}
        }
    }

    pub(crate) fn decay_peaks(&mut self, frames: usize, sample_rate: u32) {
        let decay = (-(frames as f32) / (sample_rate.max(1) as f32 * 0.18)).exp();
        for channel in &mut self.channels {
            channel.state.peak *= decay;
        }
        self.master_peak *= decay;
    }

    pub(crate) fn finish(&mut self, out: &mut [f32]) {
        // The dedicated master limiter will replace this output guard later in phase 2.
        for [left, right] in out.as_chunks_mut::<2>().0 {
            let gain = self.master.next();
            *left = (*left * gain).clamp(-1.0, 1.0);
            *right = (*right * gain).clamp(-1.0, 1.0);
            self.master_peak = self.master_peak.max(left.abs()).max(right.abs());
        }
    }

    pub(crate) fn snapshot(&self) -> MixerSnapshot {
        MixerSnapshot {
            crossfader: self.crossfader,
            curve: self.curve,
            master_db: self.master_db,
            master_peak: self.master_peak,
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
}
