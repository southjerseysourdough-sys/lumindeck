import { describe, expect, it } from 'vitest';
import contract from '../ipc-contract.json';
import type { AppInfo, EngineEvent, LoadedTrack, MixerControl, MixerSnapshot } from './types';

// Compile-time check: the JSON generated from the Rust types must satisfy the TS types, and the
// sample objects must use exactly the declared keys (excess-property checks via `satisfies`).
const appInfo = contract.appInfo satisfies AppInfo;
const loadedTrack = contract.loadedTrack satisfies LoadedTrack;
const { mixer, ...event } = contract.engineEvent;
const engineEvent = event satisfies Omit<EngineEvent, 'mixer'>;

function keysOf(value: object): string[] {
  return Object.keys(value).sort();
}

describe('IPC contract', () => {
  it('agrees on mixer control names, routing and initial state', () => {
    expect(mixer).toEqual({
      crossfader: 0,
      curve: 'blend',
      masterDb: 0,
      masterPeak: 0,
      limiterDb: 0,
      channels: (['a', 'b', 'thru', 'thru'] as const).map((side) => ({
        side,
        trimDb: 0,
        fader: 1,
        eqDb: { low: 0, mid: 0, high: 0 },
        kills: { low: false, mid: false, high: false },
        filter: 0,
        peak: 0,
      })),
    } satisfies MixerSnapshot);
    expect(contract.mixerControls).toEqual([
      { type: 'crossfader', position: -0.5 },
      { type: 'curve', curve: 'cut' },
      { type: 'trim', deck: 0, db: -3 },
      { type: 'fader', deck: 1, level: 0.5 },
      { type: 'assignment', deck: 1, side: 'thru' },
      { type: 'eq', deck: 0, band: 'low', db: -12 },
      { type: 'kill', deck: 1, band: 'high', on: true },
      { type: 'filter', deck: 0, position: -0.25 },
      { type: 'master', db: -6 },
    ] satisfies MixerControl[]);
  });

  it('has exactly the keys the TypeScript types declare', () => {
    expect(keysOf(appInfo)).toEqual(['deckCount', 'engineError', 'name', 'output', 'version']);
    expect(keysOf(loadedTrack)).toEqual(['deck', 'info', 'sampleRate', 'trackId']);
    expect(keysOf(loadedTrack.info)).toEqual([
      'durationSeconds',
      'path',
      'sourceChannels',
      'sourceSampleRate',
      'title',
    ]);
    expect(keysOf(engineEvent)).toEqual(['decks', 'sentAtNs', 'stats']);
    const deck = engineEvent.decks[0];
    expect(deck).toBeDefined();
    if (deck) {
      expect(keysOf(deck)).toEqual([
        'engineTimeNs',
        'framesReady',
        'framesTotal',
        'loading',
        'pitch',
        'playing',
        'position',
        'rate',
        'sampleRate',
        'trackId',
      ]);
    }
    expect(keysOf(engineEvent.stats)).toEqual([
      'averageLoad',
      'backendXruns',
      'bufferFrames',
      'callbacks',
      'channels',
      'lateCallbacks',
      'outputLatencyMs',
      'overruns',
      'peakLoad',
      'requestedBufferFrames',
      'sampleRate',
      'streamErrors',
      'worstGapMs',
    ]);
  });
});
