import type { MixerChannel, MixerSide, MixerSnapshot } from '@/lib/engine/types';

export function mixerChannel(side: MixerSide): MixerChannel {
  return {
    trimDb: 0,
    fader: 1,
    side,
    eqDb: { low: 0, mid: 0, high: 0 },
    kills: { low: false, mid: false, high: false },
    filter: 0,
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
    channels: [mixerChannel('a'), mixerChannel('b')],
  };
}
