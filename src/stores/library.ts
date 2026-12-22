import { listen } from '@tauri-apps/api/event';
import { open as pick } from '@tauri-apps/plugin-dialog';
import { toast } from 'sonner';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { engine, errorMessage } from '@/lib/engine/client';
import type { LibraryFolder, LibraryTrack, ScanProgress } from '@/lib/engine/types';
import type { Sort, SortBy } from '@/lib/library/view';
import { deckSnapshot, useEngineStore } from '@/stores/engine';
import { usePerformanceStore } from '@/stores/performance';
import { useTracksStore } from '@/stores/tracks';
import { useFactsStore } from '@/stores/waveforms';

/** How often a long scan shows what it has found so far. */
const REFRESH_MS = 2000;

interface LibraryState {
  /** The library takes the place of the mixer and turntables. */
  open: boolean;
  /** `null` until the library has been read once. */
  tracks: LibraryTrack[] | null;
  folders: LibraryFolder[];
  /** Set while the folders are looked through. */
  scanning: ScanProgress | null;
  search: string;
  sort: Sort;
  selected: number | null;
  toggle: () => void;
  setSearch: (search: string) => void;
  /** Sorts by a column; the same one again turns the order round. */
  sortBy: (by: SortBy) => void;
  select: (id: number | null) => void;
}

export const useLibraryStore = create<LibraryState>()(
  persist(
    (set) => ({
      open: false,
      tracks: null,
      folders: [],
      scanning: null,
      search: '',
      sort: { by: 'artist', descending: false },
      selected: null,
      toggle: () => {
        set((s) => ({ open: !s.open }));
      },
      setSearch: (search) => {
        set({ search });
      },
      sortBy: (by) => {
        // The newest first is what anyone looking at dates wants.
        set(({ sort }) => ({
          sort: { by, descending: sort.by === by ? !sort.descending : by === 'added' },
        }));
      },
      select: (selected) => {
        set({ selected });
      },
    }),
    { name: 'library', partialize: ({ sort }) => ({ sort }) },
  ),
);

let requests = 0;

/** Reads the library again. */
export async function refreshLibrary(): Promise<void> {
  requests += 1;
  const request = requests;
  try {
    const { tracks, folders } = await engine.library();
    // A later answer is already here or on its way.
    if (request === requests) useLibraryStore.setState({ tracks, folders });
  } catch (error) {
    toast.error('Could not read the library', { description: errorMessage(error) });
  }
}

let scanAgain = false;

/** Looks through the folders. Asked for during a scan, it runs once more after it. */
export async function scanLibrary(): Promise<void> {
  if (useLibraryStore.getState().scanning) {
    scanAgain = true;
    return;
  }
  useLibraryStore.setState({ scanning: { done: 0, total: 0 } });
  let shown = performance.now();
  try {
    do {
      scanAgain = false;
      await engine.scanLibrary((scanning) => {
        // The last report can arrive after the answer.
        if (!useLibraryStore.getState().scanning) return;
        useLibraryStore.setState({ scanning });
        const now = performance.now();
        if (scanning.done > 0 && now - shown > REFRESH_MS) {
          shown = now;
          void refreshLibrary();
        }
      });
    } while (scanNeeded());
  } catch (error) {
    toast.error('Could not look through the folders', {
      id: 'library-scan',
      description: errorMessage(error),
    });
  } finally {
    useLibraryStore.setState({ scanning: null });
  }
  await refreshLibrary();
}

// Set from outside while the loop waits, which the type checker cannot see.
const scanNeeded = () => scanAgain;

export async function addFolder(path: string): Promise<void> {
  try {
    await engine.addLibraryFolder(path);
  } catch (error) {
    toast.error('Could not add the folder', { description: errorMessage(error) });
    return;
  }
  await refreshLibrary();
  await scanLibrary();
}

export async function pickFolder(): Promise<void> {
  const folder = await pick({ directory: true, title: 'Add a music folder' });
  if (typeof folder === 'string') await addFolder(folder);
}

export async function removeFolder(path: string): Promise<void> {
  try {
    await engine.removeLibraryFolder(path);
  } catch (error) {
    toast.error('Could not remove the folder', { description: errorMessage(error) });
  }
  await refreshLibrary();
}

function isPlaying(deck: number): boolean {
  const snapshot = deckSnapshot(deck);
  return snapshot !== undefined && snapshot.playing && !snapshot.previewing;
}

const letter = (deck: number) => (deck === 0 ? 'A' : 'B');

/** Loads a track on a deck, but asks first if that would cut off what is playing. */
export function loadOnDeck(deck: number, path: string): void {
  const load = () => {
    void useTracksStore.getState().load(deck, path);
  };
  if (!isPlaying(deck)) {
    load();
    return;
  }
  toast.warning(`Deck ${letter(deck)} is playing`, {
    id: 'deck-playing',
    description: 'Loading a track there stops it.',
    action: { label: 'Load anyway', onClick: load },
  });
}

/** Loads a track on the deck the keys act on, or on another one if that is playing. */
export function loadOnFreeDeck(path: string): void {
  const { focusDeck } = usePerformanceStore.getState();
  const count = useEngineStore.getState().appInfo?.deckCount ?? 0;
  const decks = Array.from({ length: count }, (_, i) => (focusDeck + i) % count);
  const free = decks.find((deck) => !isPlaying(deck));
  if (free !== undefined) loadOnDeck(free, path);
  else toast.warning('Both decks are playing', { id: 'deck-playing' });
}

/** Puts what the decks have just found out about their tracks into the list. */
function learn(): void {
  const { tracks } = useLibraryStore.getState();
  if (!tracks) return;
  const news = new Map<string, Pick<LibraryTrack, 'bpm' | 'key'>>();
  for (const [deck, facts] of Object.entries(useFactsStore.getState().decks)) {
    const path = useTracksStore.getState().decks[Number(deck)]?.track?.info.path;
    if (facts && path) news.set(path, { bpm: facts.tempo?.bpm ?? null, key: facts.key });
  }
  const next = tracks.map((track) => {
    const found = news.get(track.path);
    const same =
      !found ||
      (found.bpm === track.bpm &&
        found.key?.tonic === track.key?.tonic &&
        found.key?.minor === track.key?.minor);
    return same ? track : { ...track, ...found };
  });
  if (next.some((track, i) => track !== tracks[i])) useLibraryStore.setState({ tracks: next });
}

/**
 * Reads the library and looks for changes in the folders, now and whenever the app hears of some.
 * Returns a stop function.
 */
export function startLibrary(): () => void {
  void refreshLibrary().then(() => {
    if (useLibraryStore.getState().folders.length > 0) return scanLibrary();
  });
  const stopListening = listen('library-changed', () => {
    void scanLibrary();
  });
  const stopLearning = useFactsStore.subscribe(learn);
  return () => {
    stopLearning();
    void stopListening.then((stop) => {
      stop();
    });
  };
}
