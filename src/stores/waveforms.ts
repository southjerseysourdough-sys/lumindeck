import { toast } from 'sonner';
import { create } from 'zustand';
import { engine, errorMessage } from '@/lib/engine/client';
import { WaveformBins } from '@/lib/waveform/bins';
import { useTracksStore } from '@/stores/tracks';

/** How often to ask for more while a track is still being decoded. */
const POLL_MS = 80;

interface DeckWaveform {
  trackId: number;
  bins: WaveformBins;
}

const waveforms = new Map<number, DeckWaveform>();

/** The waveform of the track on a deck, for render loops. It grows in place while decoding. */
export function deckWaveform(deck: number): DeckWaveform | undefined {
  return waveforms.get(deck);
}

async function follow(deck: number, waveform: DeckWaveform): Promise<void> {
  // The track can leave the deck during any wait; its replacement brings its own waveform.
  const gone = () => waveforms.get(deck) !== waveform;
  const { trackId, bins } = waveform;
  while (!gone()) {
    let reply: ArrayBuffer;
    try {
      reply = await engine.waveform(deck, trackId, bins.count);
    } catch (error) {
      if (!gone()) {
        toast.error('Could not draw the waveform', { description: errorMessage(error) });
      }
      return;
    }
    bins.append(new Uint8Array(reply));
    if (bins.complete) return;
    await new Promise((next) => setTimeout(next, POLL_MS));
  }
}

/** Fetches the waveform of every track that lands on a deck. Returns a stop function. */
export function startWaveformSync(): () => void {
  const update = () => {
    for (const [key, entry] of Object.entries(useTracksStore.getState().decks)) {
      const deck = Number(key);
      const trackId = entry?.track?.trackId;
      if (trackId === waveforms.get(deck)?.trackId) continue;
      if (trackId === undefined) {
        waveforms.delete(deck);
        continue;
      }
      const waveform = { trackId, bins: new WaveformBins() };
      waveforms.set(deck, waveform);
      void follow(deck, waveform);
    }
  };
  update();
  const stop = useTracksStore.subscribe(update);
  return () => {
    stop();
    waveforms.clear();
  };
}

/** Seconds of sound from one edge of the scrolling waveforms to the other. */
export const ZOOM_SECONDS = [2, 4, 8, 16, 32] as const;

interface ZoomState {
  /** Index into {@link ZOOM_SECONDS}, shared by both decks so their beats can be compared. */
  zoom: number;
  /** Positive looks closer. */
  zoomBy: (steps: number) => void;
}

export const useZoomStore = create<ZoomState>()((set) => ({
  zoom: 2,
  zoomBy: (steps) => {
    set((s) => ({ zoom: Math.min(ZOOM_SECONDS.length - 1, Math.max(0, s.zoom - steps)) }));
  },
}));
