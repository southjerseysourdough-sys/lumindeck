import { create } from 'zustand';
import { ClockSync, predictPosition } from '@/lib/engine/clock';
import type {
  AppInfo,
  DeckSnapshot,
  EngineEvent,
  EngineStats,
  MixerSnapshot,
  OutputState,
  Recording,
} from '@/lib/engine/types';

/** Engine clock mapping, shared by every render loop. Not reactive on purpose. */
export const engineClock = new ClockSync();

interface EngineState {
  appInfo: AppInfo | null;
  decks: DeckSnapshot[];
  stats: EngineStats | null;
  mixer: MixerSnapshot | null;
  recording: Recording | null;
  setAppInfo: (info: AppInfo) => void;
  setOutput: (output: OutputState) => void;
  ingest: (event: EngineEvent, receivedAtMs: number) => void;
}

export const useEngineStore = create<EngineState>()((set) => ({
  appInfo: null,
  decks: [],
  stats: null,
  mixer: null,
  recording: null,
  setAppInfo: (appInfo) => {
    set({ appInfo });
  },
  setOutput: (output) => {
    // The old stream's stats say nothing about the new one.
    set((state) => ({ appInfo: state.appInfo && { ...state.appInfo, output }, stats: null }));
  },
  ingest: (event, receivedAtMs) => {
    engineClock.observe(event.sentAtNs, receivedAtMs);
    set((state) => ({
      decks: event.decks,
      mixer: event.mixer,
      stats: event.stats ?? state.stats,
      recording: event.recording,
    }));
  },
}));

/** Where a deck is in its track as heard now, not when the engine last reported it. */
export function heardSeconds(snapshot: DeckSnapshot): number {
  const position = engineClock.ready
    ? predictPosition(snapshot, engineClock.engineNs(performance.now()))
    : snapshot.position;
  return Math.max(0, position / Math.max(snapshot.sampleRate, 1));
}

/** Latest snapshot for a deck, read outside React (render loops). */
export function deckSnapshot(deck: number): DeckSnapshot | undefined {
  return useEngineStore.getState().decks[deck];
}

/** Whether a deck plays for good, not just while its cue is held. */
export function isPlaying(deck: number): boolean {
  const snapshot = deckSnapshot(deck);
  return snapshot !== undefined && snapshot.playing && !snapshot.previewing;
}
