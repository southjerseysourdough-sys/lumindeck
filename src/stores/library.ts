import { listen } from '@tauri-apps/api/event';
import { open as pick } from '@tauri-apps/plugin-dialog';
import { toast } from 'sonner';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { engine, errorMessage } from '@/lib/engine/client';
import type {
  AnalysisProgress,
  LibraryFolder,
  LibraryTrack,
  ScanProgress,
} from '@/lib/engine/types';
import { NO_FILTERS, type Filters } from '@/lib/library/filter';
import type { Sort, SortBy, Source } from '@/lib/library/view';
import { isPlaying, useEngineStore } from '@/stores/engine';
import { usePerformanceStore } from '@/stores/performance';
import { useTracksStore } from '@/stores/tracks';
import { useFactsStore } from '@/stores/waveforms';

/** How often a long scan shows what it has found so far. */
const REFRESH_MS = 2000;
/** How often the list takes in what the analysis has found. Short files come in by the dozen. */
const ANALYSIS_MS = 300;

interface LibraryState {
  /** The library takes the place of the mixer and turntables. */
  open: boolean;
  /** `null` until the library has been read once. */
  tracks: LibraryTrack[] | null;
  folders: LibraryFolder[];
  /** Set while the folders are looked through. */
  scanning: ScanProgress | null;
  /** Goes up when tracks were found in another place, which crates and history then know them by. */
  moves: number;
  /** Set while there are tracks to analyse. */
  analysing: ScanProgress | null;
  /** The DJ wants no analysis now. */
  paused: boolean;
  search: string;
  filters: Filters;
  /** The row of filters is shown. Filters that are on count either way. */
  filtersOpen: boolean;
  sort: Sort;
  /** The list on show. */
  source: Source;
  /** How that is sorted if it is not the whole library. `null` leaves it in its own order. */
  listSort: Sort | null;
  selected: number | null;
  toggle: () => void;
  show: (source: Source) => void;
  setSearch: (search: string) => void;
  setFilters: (filters: Partial<Filters>) => void;
  clearFilters: () => void;
  toggleFilters: () => void;
  /**
   * Sorts by a column; the same one again turns the order round. In a list that has an order of its
   * own, a third time goes back to that.
   */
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
      analysing: null,
      moves: 0,
      paused: false,
      search: '',
      filters: NO_FILTERS,
      filtersOpen: false,
      sort: { by: 'artist', descending: false },
      source: 'all',
      listSort: null,
      selected: null,
      toggle: () => {
        set((s) => ({ open: !s.open }));
      },
      show: (source) => {
        set({ source, listSort: null, selected: null });
      },
      setSearch: (search) => {
        set({ search });
      },
      setFilters: (filters) => {
        set((s) => ({ filters: { ...s.filters, ...filters } }));
      },
      clearFilters: () => {
        set({ filters: NO_FILTERS });
      },
      toggleFilters: () => {
        set((s) => ({ filtersOpen: !s.filtersOpen }));
      },
      sortBy: (by) => {
        set(({ source, sort, listSort }) => {
          const now = source === 'all' ? sort : listSort;
          // The newest and the best first is what anyone looking at those wants.
          const first = by === 'added' || by === 'stars';
          const again = now?.by === by;
          const next = { by, descending: again ? !now.descending : first };
          if (source === 'all') return { sort: next };
          return { listSort: again && now.descending !== first ? null : next };
        });
      },
      select: (selected) => {
        set({ selected });
      },
    }),
    {
      name: 'library',
      // Not the filters: a start with half the music missing would puzzle anyone.
      partialize: ({ sort, paused, filtersOpen }) => ({ sort, paused, filtersOpen }),
    },
  ),
);

type News = Partial<Pick<LibraryTrack, 'bpm' | 'key' | 'unreadable' | 'stars'>>;

/** What was found since the library was last asked for, which its answer may not know yet. */
const news = new Map<string, News>();
/** Ratings given since the start. An answer that was on its way meanwhile may not know them. */
const rated = new Map<string, News>();

/** Returns the same list if there is nothing new in it. */
function withNews(tracks: LibraryTrack[], found: Map<string, News>): LibraryTrack[] {
  const next = tracks.map((track) => {
    const its = found.get(track.path);
    if (!its) return track;
    const updated = { ...track, ...its };
    const same =
      updated.bpm === track.bpm &&
      updated.unreadable === track.unreadable &&
      updated.stars === track.stars &&
      updated.key?.tonic === track.key?.tonic &&
      updated.key?.minor === track.key?.minor;
    return same ? track : updated;
  });
  return next.some((track, i) => track !== tracks[i]) ? next : tracks;
}

function spread(found: Map<string, News>): void {
  for (const [path, its] of found) news.set(path, its);
  show(found);
}

/** Puts it into the list at once. */
function show(found: Map<string, News>): void {
  const { tracks } = useLibraryStore.getState();
  if (!tracks) return;
  const next = withNews(tracks, found);
  if (next !== tracks) useLibraryStore.setState({ tracks: next });
}

let requests = 0;

/** Reads the library again. */
export async function refreshLibrary(): Promise<void> {
  requests += 1;
  const request = requests;
  news.clear();
  try {
    const { tracks, folders } = await engine.library();
    // A later answer is already here or on its way.
    if (request === requests) {
      useLibraryStore.setState({ tracks: withNews(withNews(tracks, news), rated), folders });
    }
  } catch (error) {
    toast.error('Could not read the library', { description: errorMessage(error) });
  }
}

/** Gives a track 1 to 5 stars, or none with 0. */
export async function rateTrack(path: string, stars: number): Promise<void> {
  const its = new Map([[path, { stars }]]);
  rated.set(path, { stars });
  show(its);
  try {
    await engine.rateTrack(path, stars);
  } catch (error) {
    rated.delete(path);
    toast.error('Could not save the rating', { description: errorMessage(error) });
    await refreshLibrary();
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
      const { moved } = await engine.scanLibrary((scanning) => {
        // The last report can arrive after the answer.
        if (!useLibraryStore.getState().scanning) return;
        useLibraryStore.setState({ scanning });
        const now = performance.now();
        if (scanning.done > 0 && now - shown > REFRESH_MS) {
          shown = now;
          void refreshLibrary();
        }
      });
      if (moved > 0) useLibraryStore.setState((s) => ({ moves: s.moves + 1 }));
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
  const found = new Map<string, News>();
  for (const [deck, facts] of Object.entries(useFactsStore.getState().decks)) {
    const path = useTracksStore.getState().decks[Number(deck)]?.track?.info.path;
    if (facts && path) found.set(path, { bpm: facts.tempo?.bpm ?? null, key: facts.key });
  }
  spread(found);
}

/** Collects the reports of the analysis, so that the list changes a few times a second at most. */
function followAnalysis() {
  const found = new Map<string, News>();
  let latest: AnalysisProgress | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const show = () => {
    timer = undefined;
    spread(found);
    found.clear();
    if (latest) showProgress(latest);
  };
  return {
    hear: (progress: AnalysisProgress) => {
      latest = progress;
      if (progress.track) {
        const { path, ...its } = progress.track;
        found.set(path, its);
      }
      timer ??= setTimeout(show, ANALYSIS_MS);
    },
    stop: () => {
      clearTimeout(timer);
    },
  };
}

function showProgress({ done, total }: AnalysisProgress): void {
  useLibraryStore.setState({ analysing: total > 0 ? { done, total } : null });
}

/** Pauses the analysis of the library, also for the next start, or carries on with it. */
export async function pauseAnalysis(paused: boolean): Promise<void> {
  try {
    showProgress(await engine.pauseAnalysis(paused));
    useLibraryStore.setState({ paused });
  } catch (error) {
    toast.error(paused ? 'Could not pause the analysis' : 'Could not carry on with the analysis', {
      description: errorMessage(error),
    });
  }
}

/**
 * Reads the library and looks for changes in the folders, now and whenever the app hears of some.
 * Returns a stop function.
 */
export function startLibrary(): () => void {
  const analysis = followAnalysis();
  const listeners = [
    listen('library-changed', () => {
      void scanLibrary();
    }),
    listen<AnalysisProgress>('library-analysis', ({ payload }) => {
      analysis.hear(payload);
    }),
  ];
  void refreshLibrary().then(async () => {
    if (useLibraryStore.getState().folders.length === 0) return;
    // Before the scan, which is what sets the analysis going.
    await pauseAnalysis(useLibraryStore.getState().paused);
    await scanLibrary();
  });
  const stopLearning = useFactsStore.subscribe(learn);
  return () => {
    stopLearning();
    analysis.stop();
    for (const listener of listeners) {
      void listener.then((stop) => {
        stop();
      });
    }
  };
}
