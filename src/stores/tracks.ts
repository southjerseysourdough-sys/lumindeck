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
  /** Takes over the engine's list after an output change, when tracks may have new ids. */
  adopt: (tracks: LoadedTrack[]) => void;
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
  adopt: (tracks) => {
    const lost = Object.entries(get().decks).filter(
      ([deck, d]) => d?.track && !tracks.some((t) => t.deck === Number(deck)),
    );
    set((s) => {
      const decks = { ...s.decks };
      for (const [deck, d] of Object.entries(decks)) {
        if (d) decks[Number(deck)] = { ...d, track: null };
      }
      for (const track of tracks) {
        decks[track.deck] = { track, pending: decks[track.deck]?.pending ?? false };
      }
      return { decks };
    });
    for (const [, d] of lost) {
      toast.error('A track could not be reopened', { description: d?.track?.info.title });
    }
  },
}));
