import { describe, expect, it } from 'vitest';
import contract from '../ipc-contract.json';
import type {
  AnalysisProgress,
  AppInfo,
  Crate,
  EngineEvent,
  HotCue,
  LibraryContents,
  LoadedTrack,
  MidiDevice,
  MidiMessage,
  MixerControl,
  MixerSnapshot,
  OutputChange,
  OutputConfig,
  OutputDevice,
  OutputInfo,
  OutputState,
  Play,
  Recorded,
  Recording,
  ScanProgress,
  ScanResult,
  TrackFacts,
} from './types';

// Compile-time check: the JSON generated from the Rust types must satisfy the TS types, and the
// sample objects must use exactly the declared keys (excess-property checks via `satisfies`).
// Enum strings widen to `string` in imported JSON, so those fields are compared by value below.
type Widened<T, K extends keyof T> = Omit<T, K> & Record<K, string>;
type WideOutput = Omit<OutputState, 'config' | 'info'> & {
  config: Widened<OutputConfig, 'mode'>;
  info: Widened<OutputInfo, 'mode'>;
};
const appInfo = contract.appInfo satisfies Omit<AppInfo, 'output'> & { output: WideOutput };
const devices = contract.outputDevices satisfies OutputDevice[];
const change = contract.outputChange satisfies Omit<OutputChange, 'output'> & {
  output: WideOutput;
};
const loadedTrack = contract.loadedTrack satisfies LoadedTrack;
const facts = contract.trackFacts satisfies TrackFacts;
const { mixer, ...event } = contract.engineEvent;
const engineEvent = event satisfies Omit<EngineEvent, 'mixer'>;

function keysOf(value: object): string[] {
  return Object.keys(value).sort();
}

describe('IPC contract', () => {
  it('agrees on MIDI', () => {
    expect(contract.midiDevices).toEqual([{ name: 'Pad', error: 'busy' }] satisfies MidiDevice[]);
    expect(contract.midi).toEqual([
      { device: 'Pad', channel: 1, kind: 'control', number: 7, value: 127 },
    ] satisfies MidiMessage[]);
  });

  it('agrees on hot cues', () => {
    expect(contract.hotCue).toEqual({ seconds: 1.5, end: 3.5 } satisfies HotCue);
  });

  it('agrees on plays', () => {
    expect(contract.play).toEqual({
      id: 7,
      path: 'C:/music/track.flac',
      title: 'track',
      artist: 'artist',
      at: 1_700_000_000,
    } satisfies Play);
  });

  it('agrees on crates', () => {
    expect(contract.crate).toEqual({
      id: 2,
      name: 'Friday',
      paths: ['C:/music/track.flac'],
    } satisfies Crate);
  });

  it('agrees on the library', () => {
    expect(contract.library).toEqual({
      folders: [{ path: 'C:/music', found: true }],
      tracks: [
        {
          id: 1,
          path: 'C:/music/track.flac',
          title: 'track',
          artist: 'artist',
          album: 'album',
          genre: 'House',
          seconds: 240.5,
          added: 1_700_000_000,
          bpm: 124,
          key: { tonic: 9, minor: true },
          unreadable: false,
          stars: 4,
        },
      ],
    } satisfies LibraryContents);
    expect(contract.analysis).toEqual({
      done: 3,
      total: 20,
      paused: false,
      track: {
        path: 'C:/music/track.flac',
        bpm: 124,
        key: { tonic: 9, minor: true },
        unreadable: false,
      },
    } satisfies AnalysisProgress);
    expect(contract.scanProgress).toEqual({ done: 50, total: 120 } satisfies ScanProgress);
    expect(contract.scan).toEqual({ read: 120, gone: 1, moved: 2, unread: 0 } satisfies ScanResult);
  });

  it('agrees on tempo, beats and key', () => {
    expect(facts).toEqual({
      tempo: { bpm: 126.5, beats: [0.25, 0.75], firstBar: 1 },
      key: { tonic: 9, minor: true },
      loudness: -9.5,
    } satisfies TrackFacts);
  });

  it('agrees on mixer control names, routing and initial state', () => {
    expect(mixer).toEqual({
      crossfader: 0,
      curve: 'blend',
      masterDb: 0,
      masterPeak: 0,
      limiterDb: 0,
      phones: { output: 'off', mix: 0, levelDb: -12 },
      fx: [
        { kind: 'echo', on: false, beats: 0.5, amount: 0.5, decks: [true, false, false, false] },
        { kind: 'reverb', on: false, beats: 4, amount: 0.5, decks: [false, true, false, false] },
      ],
      channels: (['a', 'b', 'thru', 'thru'] as const).map((side) => ({
        side,
        trimDb: 0,
        fader: 1,
        eqDb: { low: 0, mid: 0, high: 0 },
        kills: { low: false, mid: false, high: false },
        filter: 0,
        cue: false,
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
      { type: 'cue', deck: 1, on: true },
      { type: 'phonesOutput', output: 'outputs34' },
      { type: 'phonesMix', mix: 0.25 },
      { type: 'phonesLevel', db: -18 },
      { type: 'fxKind', unit: 1, kind: 'crush' },
      { type: 'fxOn', unit: 0, on: true },
      { type: 'fxBeats', unit: 0, beats: 0.75 },
      { type: 'fxAmount', unit: 1, amount: 0.25 },
      { type: 'fxDeck', unit: 0, deck: 1, on: true },
    ] satisfies MixerControl[]);
  });

  it('has exactly the keys the TypeScript types declare', () => {
    expect(keysOf(appInfo)).toEqual([
      'deckCount',
      'libraryError',
      'name',
      'output',
      'updates',
      'version',
    ]);
    expect(appInfo.output).toEqual({
      config: { device: '{0.0.0.00000000}.{1}', mode: 'exclusive', bufferMs: 5 },
      info: {
        host: 'WASAPI',
        device: 'Speakers',
        mode: 'exclusive',
        sampleRate: 48_000,
        channels: 2,
        sampleFormat: 'f32',
        requestedBufferFrames: 240,
      },
      error: null,
      notice: null,
    } satisfies OutputState);
    expect(devices).toEqual([
      {
        id: '{0.0.0.00000000}.{1}',
        name: 'Speakers',
        isDefault: true,
        exclusive: { sampleRate: 48_000, minBufferMs: 3 },
      },
    ] satisfies OutputDevice[]);
    expect(keysOf(change)).toEqual(['output', 'refusal', 'tracks']);
    expect(keysOf(loadedTrack)).toEqual(['deck', 'info', 'sampleRate', 'trackId']);
    expect(keysOf(loadedTrack.info)).toEqual([
      'artist',
      'durationSeconds',
      'path',
      'sourceChannels',
      'sourceSampleRate',
      'title',
    ]);
    expect(keysOf(engineEvent)).toEqual(['decks', 'recording', 'sentAtNs', 'stats']);
    expect(engineEvent.recording).toEqual({ seconds: 61.5, missed: 0 } satisfies Recording);
    expect(contract.recorded).toEqual({
      path: 'C:/music/mix.wav',
      files: 1,
      seconds: 61.5,
      missed: 0,
      error: 'The disk is full',
    } satisfies Recorded);
    const deck = engineEvent.decks[0];
    expect(deck).toBeDefined();
    if (deck) {
      expect(keysOf(deck)).toEqual([
        'cue',
        'engineTimeNs',
        'following',
        'framesReady',
        'framesTotal',
        'keyLock',
        'keyShift',
        'lapped',
        'leading',
        'loading',
        'loopEnd',
        'loopStart',
        'looping',
        'pitch',
        'playing',
        'position',
        'previewing',
        'rate',
        'reverse',
        'sampleRate',
        'sync',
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
      'streamLost',
      'worstGapMs',
    ]);
  });
});
