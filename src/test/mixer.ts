import type { MixerChannel, MixerSide, MixerSnapshot } from '@/lib/engine/types';

export function mixerChannel(side: MixerSide): MixerChannel {
  return {
    trimDb: 0,
    fader: 1,
    side,
    eqDb: { low: 0, mid: 0, high: 0 },
    kills: { low: false, mid: false, high: false },
    filter: 0,
    cue: false,
    peak: 0,
  };
}

/** The mixer as the engine starts: deck A left, deck B right, everything neutral. */
export function mixerSnapshot(): MixerSnapshot {
  return {
    crossfader: 0,
    curve: 'blend',
    masterDb: 0,
    masterPeak: 0,
    limiterDb: 0,
    phones: { output: 'off', mix: 0, levelDb: -12 },
    fx: [
      { kind: 'echo', on: false, beats: 0.5, amount: 0.5, decks: [true, false] },
      { kind: 'reverb', on: false, beats: 4, amount: 0.5, decks: [false, true] },
    ],
    channels: [mixerChannel('a'), mixerChannel('b')],
  };
}
