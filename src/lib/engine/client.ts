import { Channel, invoke } from '@tauri-apps/api/core';
import type {
  MidiDevice,
  AnalysisProgress,
  AppInfo,
  Crate,
  EngineEvent,
  HotCue,
  LibraryContents,
  LoadedTrack,
  MixerControl,
  OutputChange,
  OutputConfig,
  OutputDevice,
  Play,
  RecordingFormat,
  ScanProgress,
  ScanResult,
  TrackFacts,
} from './types';

/** Typed wrappers for the Rust commands in `src-tauri/src/commands.rs`. */
export const engine = {
  appInfo: () => invoke<AppInfo>('app_info'),
  listOutputDevices: () => invoke<OutputDevice[]>('list_output_devices'),
  setOutput: (config: OutputConfig) => invoke<OutputChange>('set_output', { config }),
  loadTrack: (deck: number, path: string) => invoke<LoadedTrack>('load_track_cmd', { deck, path }),
  unloadTrack: (deck: number) => invoke<null>('unload_track', { deck }),
  library: () => invoke<LibraryContents>('library'),
  addLibraryFolder: (path: string) => invoke<null>('add_library_folder', { path }),
  removeLibraryFolder: (path: string) => invoke<null>('remove_library_folder', { path }),
  /** Finds new, changed and deleted tracks in all folders. */
  scanLibrary: (onProgress: (progress: ScanProgress) => void) => {
    const channel = new Channel<ScanProgress>();
    channel.onmessage = onProgress;
    return invoke<ScanResult>('scan_library', { channel });
  },
  rateTrack: (path: string, stars: number) => invoke<null>('rate_track', { path, stars }),
  crates: () => invoke<Crate[]>('crates'),
  addCrate: (name: string) => invoke<number>('add_crate', { name }),
  renameCrate: (id: number, name: string) => invoke<null>('rename_crate', { id, name }),
  removeCrate: (id: number) => invoke<null>('remove_crate', { id }),
  /** Puts exactly these tracks into a crate, in this order. */
  fillCrate: (id: number, paths: string[]) => invoke<null>('fill_crate', { id, paths }),
  /** The latest plays, the last one first. */
  plays: () => invoke<Play[]>('plays'),
  addPlay: (path: string, title: string, artist: string | null) =>
    invoke<Play>('add_play', { path, title, artist }),
  removePlay: (id: number) => invoke<null>('remove_play', { id }),
  /** Pauses the analysis of the library or carries on with it, and tells how far it is. */
  pauseAnalysis: (paused: boolean) => invoke<AnalysisProgress>('pause_analysis', { paused }),
  /** Raw bytes; see `WaveformBins.append`. */
  waveform: (deck: number, trackId: number, from: number) =>
    invoke<ArrayBuffer>('waveform', { deck, trackId, from }),
  /** `null` while tempo and key are being worked out. */
  trackFacts: (deck: number, trackId: number) =>
    invoke<TrackFacts | null>('track_facts', { deck, trackId }),
  play: (deck: number) => invoke<null>('play', { deck }),
  pause: (deck: number) => invoke<null>('pause', { deck }),
  seek: (deck: number, seconds: number) => invoke<null>('seek', { deck, seconds }),
  /** The cue button goes down; `cueEnd` when it comes up. */
  cue: (deck: number, snap: boolean) => invoke<null>('cue', { deck, snap }),
  /** Jumps to a hot cue; `cueEnd` when it is let go. */
  hotCue: (deck: number, cue: HotCue, snap: boolean) =>
    invoke<null>('hot_cue', { deck, cue, snap }),
  cueEnd: (deck: number) => invoke<null>('cue_end', { deck }),
  /** Repeats a stretch of track. A roll ends with `endRoll`, where the track would be by then. */
  setLoop: (deck: number, start: number, end: number, roll: boolean) =>
    invoke<null>('set_loop', { deck, start, end, roll }),
  endRoll: (deck: number) => invoke<null>('end_roll', { deck }),
  exitLoop: (deck: number) => invoke<null>('exit_loop', { deck }),
  /** Goes back to the last loop. */
  reloop: (deck: number) => invoke<null>('reloop', { deck }),
  sync: (deck: number, on: boolean) => invoke<null>('sync', { deck, on }),
  saveMapping: (path: string, mapping: unknown) => invoke<null>('save_mapping', { path, mapping }),
  readMapping: (path: string) => invoke<unknown>('read_mapping', { path }),
  midiDevices: () => invoke<MidiDevice[]>('midi_devices'),
  reverse: (deck: number, on: boolean) => invoke<null>('reverse', { deck, on }),
  brake: (deck: number) => invoke<null>('brake', { deck }),
  /** Seconds the motors take to start and to brake. */
  setMotor: (start: number, brake: number) => invoke<null>('set_motor', { start, brake }),
  spinback: (deck: number) => invoke<null>('spinback', { deck }),
  /** Moves the playhead without losing the beat. */
  beatJump: (deck: number, seconds: number) => invoke<null>('beat_jump', { deck, seconds }),
  hotCues: (deck: number, trackId: number) =>
    invoke<(HotCue | null)[]>('hot_cues', { deck, trackId }),
  saveHotCue: (deck: number, trackId: number, slot: number, cue: HotCue | null) =>
    invoke<null>('save_hot_cue', { deck, trackId, slot, cue }),
  setPitch: (deck: number, ratio: number) => invoke<null>('set_pitch', { deck, ratio }),
  bend: (deck: number, ratio: number) => invoke<null>('bend', { deck, ratio }),
  setKeyLock: (deck: number, on: boolean) => invoke<null>('set_key_lock', { deck, on }),
  setKeyShift: (deck: number, semitones: number) =>
    invoke<null>('set_key_shift', { deck, semitones }),
  scratchGrab: (deck: number) => invoke<null>('scratch_grab', { deck }),
  scratchMove: (deck: number, seconds: number) => invoke<null>('scratch_move', { deck, seconds }),
  /** Moves the record this far from where it was taken and holds it. 0 goes back and lets go. */
  scratchStroke: (deck: number, seconds: number, time: number) =>
    invoke<null>('scratch_stroke', { deck, seconds, time }),
  scratchRelease: (deck: number) => invoke<null>('scratch_release', { deck }),
  setMixer: (change: MixerControl) => invoke<null>('set_mixer', { change }),
  resetStats: () => invoke<null>('reset_stats'),
  /** Records the master to a file of this name in the user's music folder. */
  startRecording: (name: string, format: RecordingFormat) =>
    invoke<null>('start_recording', { name, format }),
  /** Resolves once the file is complete. */
  stopRecording: () => invoke<null>('stop_recording'),
  /** Shows a recording in Explorer. */
  showRecording: (path: string) => invoke<null>('show_recording', { path }),
  /** Shows the licenses of the open source software in the app in Explorer. */
  showLicenses: () => invoke<null>('show_licenses'),
  /** Closes the app without asking. */
  quit: () => invoke<null>('quit'),
  /** The answer to `close-asked` was no. */
  stayOpen: () => invoke<null>('stay_open'),
  /** The newer version, if there is one. */
  findUpdate: () => invoke<string | null>('find_update'),
  /** Does not come back when it works: the app closes and starts again. */
  installUpdate: () => invoke<null>('install_update'),
  subscribe: (onEvent: (event: EngineEvent) => void) => {
    const channel = new Channel<EngineEvent>();
    channel.onmessage = onEvent;
    return invoke<null>('subscribe_engine', { channel });
  },
};

/** Extensions the decoder handles, for the file picker. */
export const AUDIO_EXTENSIONS = [
  'mp3',
  'wav',
  'aif',
  'aiff',
  'aifc',
  'flac',
  'm4a',
  'aac',
  'mp4',
  'ogg',
  'oga',
];

export function errorMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  return 'Something went wrong';
}
