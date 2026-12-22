/**
 * IPC types. They mirror the Rust structs in `src-tauri/src/ipc.rs` and
 * `crates/engine/src/state.rs`; `ipc-contract.test.ts` checks them against the JSON contract that
 * a Rust test generates, so the two sides cannot drift silently.
 */

export interface OutputInfo {
  host: string;
  device: string;
  sampleRate: number;
  channels: number;
  sampleFormat: string;
  requestedBufferFrames: number | null;
}

export interface AppInfo {
  name: string;
  version: string;
  output: OutputInfo | null;
  engineError: string | null;
  deckCount: number;
}

export interface TrackInfo {
  path: string;
  title: string;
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
  peak: number;
}

export interface MixerSnapshot {
  crossfader: number;
  curve: CrossfadeCurve;
  masterDb: number;
  masterPeak: number;
  /** How far the limiter is turning the master down, in dB. */
  limiterDb: number;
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
  | { type: 'master'; db: number };

export interface EngineEvent {
  sentAtNs: number;
  decks: DeckSnapshot[];
  mixer: MixerSnapshot;
  stats: EngineStats | null;
}
