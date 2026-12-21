import { create } from 'zustand';
import { toast } from 'sonner';
import { engine, errorMessage } from '@/lib/engine/client';
import type { LoadedTrack } from '@/lib/engine/types';

interface DeckTrack {
  track: LoadedTrack | null;
  /** A load request is in flight (probing the file). */
  pending: boolean;
}

interface TracksState {
  decks: Record<number, DeckTrack | undefined>;
  load: (deck: number, path: string) => Promise<void>;
  unload: (deck: number) => Promise<void>;
}

export const useTracksStore = create<TracksState>()((set, get) => ({
  decks: {},
  load: async (deck, path) => {
    if (get().decks[deck]?.pending) return;
    set((s) => ({
      decks: { ...s.decks, [deck]: { track: s.decks[deck]?.track ?? null, pending: true } },
    }));
    try {
      const track = await engine.loadTrack(deck, path);
      set((s) => ({ decks: { ...s.decks, [deck]: { track, pending: false } } }));
    } catch (error) {
      set((s) => ({
        decks: { ...s.decks, [deck]: { track: s.decks[deck]?.track ?? null, pending: false } },
      }));
      toast.error('Could not load the track', { description: errorMessage(error) });
    }
  },
  unload: async (deck) => {
    if (get().decks[deck]?.pending) return;
    try {
      await engine.unloadTrack(deck);
      set((s) => ({ decks: { ...s.decks, [deck]: { track: null, pending: false } } }));
    } catch (error) {
      toast.error('Could not eject the track', { description: errorMessage(error) });
    }
  },
}));
