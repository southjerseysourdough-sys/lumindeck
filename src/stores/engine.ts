import { create } from 'zustand';
import { ClockSync } from '@/lib/engine/clock';
import type {
  AppInfo,
  DeckSnapshot,
  EngineEvent,
  EngineStats,
  MixerSnapshot,
} from '@/lib/engine/types';

/** Engine clock mapping, shared by every render loop. Not reactive on purpose. */
export const engineClock = new ClockSync();

interface EngineState {
  appInfo: AppInfo | null;
  decks: DeckSnapshot[];
  stats: EngineStats | null;
  mixer: MixerSnapshot | null;
  setAppInfo: (info: AppInfo) => void;
  ingest: (event: EngineEvent, receivedAtMs: number) => void;
}

export const useEngineStore = create<EngineState>()((set) => ({
  appInfo: null,
  decks: [],
  stats: null,
  mixer: null,
  setAppInfo: (appInfo) => {
    set({ appInfo });
  },
  ingest: (event, receivedAtMs) => {
    engineClock.observe(event.sentAtNs, receivedAtMs);
    set((state) => ({ decks: event.decks, mixer: event.mixer, stats: event.stats ?? state.stats }));
  },
}));

/** Latest snapshot for a deck, read outside React (render loops). */
export function deckSnapshot(deck: number): DeckSnapshot | undefined {
  return useEngineStore.getState().decks[deck];
}
