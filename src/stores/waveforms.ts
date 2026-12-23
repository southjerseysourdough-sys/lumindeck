import { toast } from 'sonner';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { engine, errorMessage } from '@/lib/engine/client';
import type { TrackFacts } from '@/lib/engine/types';
import type { KeyNotation } from '@/lib/performance/key';
import type { WaveColors } from '@/lib/waveform/draw';
import { BINS_PER_SECOND, WaveformBins } from '@/lib/waveform/bins';
import { useTracksStore } from '@/stores/tracks';

/** How often to ask for more while a track is still being decoded. */
const POLL_MS = 80;
/** The first answer comes sooner: a track from the library is there at once. */
const FIRST_POLL_MS = 15;

interface DeckWaveform {
  trackId: number;
  /** Length of the track if the file states it. */
  seconds: number | null;
  bins: WaveformBins;
}

const waveforms = new Map<number, DeckWaveform>();

/** The waveform of the track on a deck, for render loops. It grows in place while decoding. */
export function deckWaveform(deck: number): DeckWaveform | undefined {
  return waveforms.get(deck);
}

interface FactsState {
  /** `null` while the track is being analysed; missing without a track. */
  decks: Record<number, TrackFacts | null | undefined>;
}

/** Tempo, beats and key of the loaded tracks. */
export const useFactsStore = create<FactsState>()(() => ({ decks: {} }));

function setFacts(deck: number, facts: TrackFacts | null | undefined): void {
  useFactsStore.setState((s) => ({ decks: { ...s.decks, [deck]: facts } }));
}

interface ProgressState {
  /**
   * How much of the track has been listened to, in whole percent. `null` once all of it has, while
   * beat and key are worked out, or if the length is not known.
   */
  decks: Record<number, number | null | undefined>;
}

/** How far the analysis of the loaded tracks is. Only means something while facts are `null`. */
export const useProgressStore = create<ProgressState>()(() => ({ decks: {} }));

function setProgress(deck: number, { bins, seconds }: DeckWaveform): void {
  const percent =
    seconds === null || seconds <= 0 || bins.complete
      ? null
      : Math.min(100, Math.floor((bins.count / BINS_PER_SECOND / seconds) * 100));
  useProgressStore.setState((s) => ({ decks: { ...s.decks, [deck]: percent } }));
}

interface WaveColorState {
  colors: WaveColors;
  toggle: () => void;
}

export const useWaveColorStore = create<WaveColorState>()(
  persist(
    (set) => ({
      colors: 'deck',
      toggle: () => {
        set((s) => ({ colors: s.colors === 'deck' ? 'bands' : 'deck' }));
      },
    }),
    { name: 'wave-colors' },
  ),
);

interface NotationState {
  notation: KeyNotation;
  toggle: () => void;
}

export const useNotationStore = create<NotationState>()(
  persist(
    (set) => ({
      notation: 'camelot',
      toggle: () => {
        set((s) => ({ notation: s.notation === 'camelot' ? 'standard' : 'camelot' }));
      },
    }),
    { name: 'key-notation' },
  ),
);

async function follow(deck: number, waveform: DeckWaveform): Promise<void> {
  // The track can leave the deck during any wait; its replacement brings its own waveform.
  const gone = (): boolean => waveforms.get(deck) !== waveform;
  const { trackId, bins } = waveform;
  const pause = () =>
    new Promise((next) => setTimeout(next, bins.count === 0 ? FIRST_POLL_MS : POLL_MS));
  try {
    for (;;) {
      const reply = await engine.waveform(deck, trackId, bins.count);
      if (gone()) return;
      bins.append(new Uint8Array(reply));
      setProgress(deck, waveform);
      if (bins.complete) break;
      await pause();
      if (gone()) return;
    }
    let facts = await engine.trackFacts(deck, trackId);
    while (!facts) {
      await pause();
      if (gone()) return;
      facts = await engine.trackFacts(deck, trackId);
    }
    if (!gone()) setFacts(deck, facts);
  } catch (error) {
    if (gone()) return;
    setFacts(deck, { tempo: null, key: null, loudness: null });
    toast.error('Could not analyse the track', { description: errorMessage(error) });
  }
}

/** Fetches the waveform, tempo and key of every track that lands on a deck. Returns a stop function. */
export function startWaveformSync(): () => void {
  const update = () => {
    for (const [key, entry] of Object.entries(useTracksStore.getState().decks)) {
      const deck = Number(key);
      const trackId = entry?.track?.trackId;
      if (trackId === waveforms.get(deck)?.trackId) continue;
      if (trackId === undefined) {
        waveforms.delete(deck);
        setFacts(deck, undefined);
        continue;
      }
      const seconds = entry?.track?.info.durationSeconds ?? null;
      const waveform = { trackId, seconds, bins: new WaveformBins() };
      waveforms.set(deck, waveform);
      setFacts(deck, null);
      setProgress(deck, waveform);
      void follow(deck, waveform);
    }
  };
  update();
  const stop = useTracksStore.subscribe(update);
  return () => {
    stop();
    waveforms.clear();
    useFactsStore.setState({ decks: {} });
    useProgressStore.setState({ decks: {} });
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
