/**
 * IPC types. They mirror the Rust structs in `src-tauri/src/ipc.rs` and
 * `crates/engine/src/state.rs`; `ipc-contract.test.ts` checks them against the JSON contract that
 * a Rust test generates, so the two sides cannot drift silently.
 */

export type OutputMode = 'shared' | 'exclusive';

export interface OutputConfig {
  /** Windows' device id; null follows the Windows default. */
  device: string | null;
  mode: OutputMode;
  /** Exclusive-mode buffer. */
  bufferMs: number;
}

export interface OutputInfo {
  host: string;
  device: string;
  mode: OutputMode;
  sampleRate: number;
  channels: number;
  sampleFormat: string;
  /** The buffer we set, in exclusive mode; null when Windows chose it. */
  requestedBufferFrames: number | null;
}

export interface OutputState {
  config: OutputConfig;
  /** Null when audio is not running. */
  info: OutputInfo | null;
  error: string | null;
  notice: string | null;
}

export interface OutputDevice {
  id: string;
  name: string;
  isDefault: boolean;
  /** Null when the device cannot be used exclusively. */
  exclusive: { sampleRate: number; minBufferMs: number } | null;
}

export interface OutputChange {
  output: OutputState;
  tracks: LoadedTrack[];
  /** Why the requested output was refused, if the previous one is back in use. */
  refusal: string | null;
}

export interface AppInfo {
  name: string;
  version: string;
  output: OutputState;
  deckCount: number;
  /** Why nothing is remembered about tracks, if the library could not be opened. */
  libraryError: string | null;
  /** Whether this build can update itself. */
  updates: boolean;
}

export interface TrackInfo {
  path: string;
  title: string;
  artist: string | null;
  sourceSampleRate: number;
  sourceChannels: number;
  durationSeconds: number | null;
}

export interface LoadedTrack {
  deck: number;
  trackId: number;
  info: TrackInfo;
  sampleRate: number;
}

export interface TrackTempo {
  bpm: number;
  /** Time of every beat in seconds. */
  beats: number[];
  /** Index of the first beat that starts a bar; every fourth one after it does too. */
  firstBar: number;
}

export interface TrackKey {
  /** 0 is C, 11 is B. */
  tonic: number;
  minor: boolean;
}

/** What the analysis found out. `null` where a track has no clear answer. */
export interface TrackFacts {
  tempo: TrackTempo | null;
  key: TrackKey | null;
  /** Loudness of the whole track in LUFS. */
  loudness: number | null;
}

export interface LibraryTrack {
  id: number;
  path: string;
  title: string;
  artist: string | null;
  album: string | null;
  genre: string | null;
  seconds: number | null;
  /** Seconds since 1970. */
  added: number;
  /** Both are `null` until the track has been analysed. */
  bpm: number | null;
  key: TrackKey | null;
  /** The analysis could not read the file. */
  unreadable: boolean;
  /** 1 to 5, or 0 without a rating. */
  stars: number;
}

/** What the analysis of a track in the library found. */
export type AnalysedTrack = Pick<LibraryTrack, 'path' | 'bpm' | 'key' | 'unreadable'>;

/** How far the analysis of the library is. */
export interface AnalysisProgress {
  /** Out of `total`. Both are 0 when there is nothing to do. */
  done: number;
  total: number;
  paused: boolean;
  /** The track that was just finished. */
  track: AnalysedTrack | null;
}

export interface LibraryFolder {
  path: string;
  /** `false` if it is not there now, as when its drive is unplugged. */
  found: boolean;
}

export interface LibraryContents {
  folders: LibraryFolder[];
  tracks: LibraryTrack[];
}

/** A list of tracks in the DJ's own order. */
export interface Crate {
  /** 0 is for the tracks to play next, which has no name. */
  id: number;
  name: string;
  /** Also of tracks that are not in the library now. */
  paths: string[];
}

/** A track that was played. */
export interface Play {
  id: number;
  path: string;
  /** As they were then. */
  title: string;
  artist: string | null;
  /** Seconds since 1970. */
  at: number;
}

export interface ScanProgress {
  done: number;
  total: number;
}

export interface ScanResult {
  /** New or changed tracks. */
  read: number;
  /** Tracks that are not there any more. */
  gone: number;
  /** Known tracks that are in another place now, so crates and history have changed. */
  moved: number;
  /** Places that could not be looked into. */
  unread: number;
}

/** A hot cue in seconds; one with an end is a saved loop. */
export interface HotCue {
  seconds: number;
  end: number | null;
}

export interface DeckSnapshot {
  trackId: number;
  playing: boolean;
  /** Playhead in engine frames at `engineTimeNs`. */
  position: number;
  /** Frames per output frame (1 = normal speed, 0 when stopped). */
  rate: number;
  framesReady: number;
  framesTotal: number;
  loading: boolean;
  /** Engine clock (ns since start) at which `position` is heard. */
  engineTimeNs: number;
  sampleRate: number;
  /** Motor speed ratio from the pitch fader and 33/45 switch (1 = 33⅓ rpm, no pitch). */
  pitch: number;
  /** The key stays put when the tempo changes. */
  keyLock: boolean;
  /** Key change in semitones. */
  keyShift: number;
  /** The cue point, in frames. */
  cue: number;
  /** Plays only while a cue is held, then returns to it. */
  previewing: boolean;
  /** The last loop set, in frames; both 0 without one. */
  loopStart: number;
  loopEnd: number;
  /** That loop repeats now. */
  looping: boolean;
  /** The playhead came round the loop at least once. */
  lapped: boolean;
  /** The motor runs backwards. */
  reverse: boolean;
  /** The sync switch is on. */
  sync: boolean;
  /** Tempo and beat come from the leading deck now. */
  following: boolean;
  /** Another deck follows this one. */
  leading: boolean;
}

export interface EngineStats {
  callbacks: number;
  overruns: number;
  lateCallbacks: number;
  worstGapMs: number;
  backendXruns: number;
  peakLoad: number;
  averageLoad: number;
  bufferFrames: number;
  requestedBufferFrames: number;
  outputLatencyMs: number;
  sampleRate: number;
  channels: number;
  streamErrors: number;
  /** Audio has stopped because the device went away. */
  streamLost: boolean;
}

export type MixerSide = 'a' | 'thru' | 'b';
export type CrossfadeCurve = 'blend' | 'cut';

export type EqBand = 'low' | 'mid' | 'high';

export interface MixerChannel {
  trimDb: number;
  fader: number;
  side: MixerSide;
  /** -26 (fully off) to +6. */
  eqDb: Record<EqBand, number>;
  kills: Record<EqBand, boolean>;
  /** -1 low pass closed, 0 off, 1 high pass fully up. */
  filter: number;
  /** Heard in the headphones, before the fader. */
  cue: boolean;
  peak: number;
}

/** Split: master left, headphones right. Outputs 3/4 need a device that has them. */
export type PhonesOutput = 'off' | 'split' | 'outputs34';

export interface PhonesSnapshot {
  output: PhonesOutput;
  /** 0 plays only the cued channels, 1 only the master. */
  mix: number;
  levelDb: number;
}

export type FxKind = 'echo' | 'reverb' | 'flanger' | 'phaser' | 'filter' | 'crush' | 'gate';

/** An effect unit. It comes after the faders. */
export interface FxSnapshot {
  kind: FxKind;
  on: boolean;
  /** Length of the effect. */
  beats: number;
  /** From 0 (nothing) to 1. */
  amount: number;
  /** The decks it works on. */
  decks: boolean[];
}

export interface MixerSnapshot {
  crossfader: number;
  curve: CrossfadeCurve;
  masterDb: number;
  masterPeak: number;
  /** How far the limiter is turning the master down, in dB. */
  limiterDb: number;
  phones: PhonesSnapshot;
  fx: FxSnapshot[];
  channels: MixerChannel[];
}

export type MixerControl =
  | { type: 'crossfader'; position: number }
  | { type: 'curve'; curve: CrossfadeCurve }
  | { type: 'trim'; deck: number; db: number }
  | { type: 'fader'; deck: number; level: number }
  | { type: 'assignment'; deck: number; side: MixerSide }
  | { type: 'eq'; deck: number; band: EqBand; db: number }
  | { type: 'kill'; deck: number; band: EqBand; on: boolean }
  | { type: 'filter'; deck: number; position: number }
  | { type: 'master'; db: number }
  | { type: 'cue'; deck: number; on: boolean }
  | { type: 'phonesOutput'; output: PhonesOutput }
  | { type: 'phonesMix'; mix: number }
  | { type: 'phonesLevel'; db: number }
  | { type: 'fxKind'; unit: number; kind: FxKind }
  | { type: 'fxOn'; unit: number; on: boolean }
  | { type: 'fxBeats'; unit: number; beats: number }
  | { type: 'fxAmount'; unit: number; amount: number }
  | { type: 'fxDeck'; unit: number; deck: number; on: boolean };

export interface EngineEvent {
  sentAtNs: number;
  decks: DeckSnapshot[];
  mixer: MixerSnapshot;
  stats: EngineStats | null;
  /** `null` while nothing is recorded. */
  recording: Recording | null;
}

export type RecordingFormat = 'wav' | 'flac';

/** How far a recording is. */
export interface Recording {
  seconds: number;
  /** What is missing because the disk was too slow, in seconds. */
  missed: number;
}

/** A recording that has ended. */
export interface Recorded extends Recording {
  /** The file, or the first of several if it got too long for one. */
  path: string;
  files: number;
  /** Why it ended by itself. */
  error: string | null;
}

/** A MIDI controller that is connected. */
export interface MidiDevice {
  name: string;
  /** Why nothing comes from it. */
  error: string | null;
}

/** What one knob, fader or button of a controller did. */
export interface MidiMessage {
  device: string;
  /** 1 to 16. */
  channel: number;
  kind: 'note' | 'control' | 'bend';
  number: number;
  /** Up to 127, or up to 16,383 for `bend`. */
  value: number;
}
