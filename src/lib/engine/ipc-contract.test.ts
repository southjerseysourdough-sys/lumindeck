import { describe, expect, it } from 'vitest';
import contract from '../ipc-contract.json';
import type { AppInfo, EngineEvent, LoadedTrack } from './types';

// Compile-time check: the JSON generated from the Rust types must satisfy the TS types, and the
// sample objects must use exactly the declared keys (excess-property checks via `satisfies`).
const appInfo = contract.appInfo satisfies AppInfo;
const loadedTrack = contract.loadedTrack satisfies LoadedTrack;
const engineEvent = contract.engineEvent satisfies EngineEvent;

function keysOf(value: object): string[] {
  return Object.keys(value).sort();
}

describe('IPC contract', () => {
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
