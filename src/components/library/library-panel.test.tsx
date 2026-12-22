import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import type {
  AnalysisProgress,
  AppInfo,
  DeckSnapshot,
  LibraryContents,
  LibraryTrack,
  ScanProgress,
} from '@/lib/engine/types';
import { useCratesStore } from '@/stores/crates';
import { useEngineStore } from '@/stores/engine';
import {
  addFolder,
  refreshLibrary,
  scanLibrary,
  startLibrary,
  useLibraryStore,
} from '@/stores/library';
import { useTrackDragStore } from '@/stores/track-drag';
import { useTracksStore } from '@/stores/tracks';
import { useFactsStore } from '@/stores/waveforms';
import { LibraryPanel } from './library-panel';

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), warning: vi.fn() }),
}));
const { heard } = vi.hoisted(() => ({
  heard: new Map<string, (event: { payload: unknown }) => void>(),
}));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((name: string, handler: (event: { payload: unknown }) => void) => {
    heard.set(name, handler);
    return Promise.resolve(() => undefined);
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));
vi.mock('@/lib/engine/client', () => ({
  engine: {
    library: vi.fn(),
    scanLibrary: vi.fn(() => Promise.resolve({ read: 0, gone: 0, moved: 0, unread: 0 })),
    addLibraryFolder: vi.fn(() => Promise.resolve(null)),
    fillCrate: vi.fn(() => Promise.resolve(null)),
    addCrate: vi.fn(() => Promise.resolve(5)),
    renameCrate: vi.fn(() => Promise.resolve(null)),
    rateTrack: vi.fn(() => Promise.resolve(null)),
    removeLibraryFolder: vi.fn(() => Promise.resolve(null)),
    pauseAnalysis: vi.fn((paused: boolean) =>
      Promise.resolve({ done: 1, total: 3, paused, track: null }),
    ),
  },
  errorMessage: String,
}));

const track = (id: number, title: string, artist: string): LibraryTrack => ({
  id,
  path: `C:/music/${title}.mp3`,
  title,
  artist,
  album: null,
  genre: null,
  seconds: 61.6,
  added: 1_700_000_000,
  bpm: null,
  key: null,
  unreadable: false,
  stars: 0,
});
const tracks = [track(1, 'Blue', 'Nina'), track(2, 'Red', 'Zed'), track(3, 'Green', 'Abe')];
const folders = [{ path: 'C:/music', found: true }];
const load = vi.fn(() => Promise.resolve());
const playing = (...decks: boolean[]) => {
  useEngineStore.setState({
    appInfo: { deckCount: 2 } as AppInfo,
    decks: decks.map((on) => ({ playing: on, previewing: false }) as DeckSnapshot),
  });
};
const tell = (name: string, payload?: unknown) => {
  heard.get(name)?.({ payload });
};
const shown = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.children[1]?.textContent);
const selected = () => screen.queryByRole('row', { selected: true })?.children[1]?.textContent;

beforeEach(() => {
  // jsdom has no layout, and the list only draws the rows that fit.
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400);
  vi.mocked(engine.library).mockResolvedValue({ folders, tracks });
  useLibraryStore.setState({ ...useLibraryStore.getInitialState(), tracks, folders });
  useTracksStore.setState({ decks: {}, load });
  playing(false, false);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  useFactsStore.setState({ decks: {} });
});

it('sorts, searches and is browsed with the keys', async () => {
  render(<LibraryPanel />);
  expect(shown()).toEqual(['Green', 'Blue', 'Red']);
  expect(screen.getAllByText('1:02')).toHaveLength(3);
  fireEvent.click(screen.getByRole('button', { name: 'Title' }));
  fireEvent.click(screen.getByRole('button', { name: 'Title' }));
  expect(shown()).toEqual(['Red', 'Green', 'Blue']);

  const grid = screen.getByRole('grid');
  expect(document.activeElement).toBe(grid);
  fireEvent.keyDown(grid, { key: 'ArrowDown' });
  expect(selected()).toBe('Red');
  fireEvent.keyDown(grid, { key: 'End' });
  expect(selected()).toBe('Blue');
  fireEvent.keyDown(grid, { key: 'ArrowUp' });
  fireEvent.keyDown(grid, { key: 'Enter' });
  expect(load).toHaveBeenLastCalledWith(0, 'C:/music/Green.mp3');
  fireEvent.keyDown(grid, { key: 'Enter', shiftKey: true });
  expect(load).toHaveBeenLastCalledWith(1, 'C:/music/Green.mp3');

  const field = screen.getByRole('searchbox');
  fireEvent.change(field, { target: { value: 'nina' } });
  await waitFor(() => {
    expect(shown()).toEqual(['Blue']);
  });
  expect(screen.getByText(/1 of 3 tracks/)).toBeDefined();
  fireEvent.keyDown(field, { key: 'ArrowDown' });
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(load).toHaveBeenLastCalledWith(0, 'C:/music/Blue.mp3');
});

it('spares a deck that is playing unless told otherwise', () => {
  render(<LibraryPanel />);
  const row = screen.getByRole('row', { name: /Blue/ });
  playing(true, false);
  fireEvent.doubleClick(row);
  expect(load).toHaveBeenLastCalledWith(1, 'C:/music/Blue.mp3');
  playing(true, true);
  fireEvent.doubleClick(row);
  expect(load).toHaveBeenCalledTimes(1);

  // Dropped on it on purpose, it asks.
  const deck = document.createElement('div');
  deck.dataset.deckIndex = '0';
  document.elementFromPoint = () => deck;
  fireEvent.pointerDown(row, { button: 0, clientX: 10, clientY: 10 });
  const at = (x: number) => ({ bubbles: true, clientX: x, clientY: 10, buttons: 1 });
  act(() => {
    document.dispatchEvent(new MouseEvent('pointermove', at(12)));
  });
  expect(useTrackDragStore.getState().drag).toBeNull();
  act(() => {
    document.dispatchEvent(new MouseEvent('pointermove', at(90)));
  });
  expect(useTrackDragStore.getState()).toMatchObject({ drag: { title: 'Blue' }, deck: 0 });
  act(() => {
    document.dispatchEvent(new MouseEvent('pointerup', at(90)));
  });
  expect(useTrackDragStore.getState().drag).toBeNull();
  expect(load).toHaveBeenCalledTimes(1);
  const options = vi.mocked(toast.warning).mock.calls.at(-1)?.[1];
  const action = options?.action as unknown as { onClick: () => void };
  action.onClick();
  expect(load).toHaveBeenLastCalledWith(0, 'C:/music/Blue.mp3');
});

it('looks again when a folder is added during a scan, and shows how far it is', async () => {
  let report: (progress: ScanProgress) => void = () => undefined;
  let finish: () => void = () => undefined;
  vi.mocked(engine.scanLibrary).mockImplementationOnce(
    (onProgress) =>
      new Promise((resolve) => {
        report = onProgress;
        finish = () => {
          resolve({ read: 0, gone: 0, moved: 0, unread: 0 });
        };
      }),
  );
  render(<LibraryPanel />);
  let scan = Promise.resolve();
  act(() => {
    scan = scanLibrary();
    report({ done: 50, total: 1200 });
  });
  expect(screen.getByRole('status').textContent).toContain('50 of 1,200');
  await act(async () => {
    await addFolder('D:/more');
  });
  expect(engine.scanLibrary).toHaveBeenCalledTimes(1);
  await act(async () => {
    finish();
    await scan;
  });
  expect(engine.scanLibrary).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('status')).toBeNull();
});

it('invites to add a folder, and learns what a deck finds out', async () => {
  useLibraryStore.setState({ tracks: [], folders: [] });
  const { unmount } = render(<LibraryPanel />);
  expect(screen.getByText('Add your music')).toBeDefined();
  unmount();

  const stop = startLibrary();
  await waitFor(() => {
    expect(engine.scanLibrary).toHaveBeenCalled();
    expect(useLibraryStore.getState().scanning).toBeNull();
  });
  useTracksStore.setState({
    decks: { 1: { pending: false, track: { info: { path: 'C:/music/Red.mp3' } } as never } },
  });
  const key = { tonic: 9, minor: true };
  useFactsStore.setState({
    decks: { 1: { tempo: { bpm: 124, beats: [], firstBar: 0 }, key, loudness: null } },
  });
  expect(useLibraryStore.getState().tracks?.[1]).toMatchObject({ bpm: 124, key });
  expect(useLibraryStore.getState().tracks?.[0]).toBe(tracks[0]);

  expect(useLibraryStore.getState().moves).toBe(0);
  vi.mocked(engine.scanLibrary).mockResolvedValueOnce({ read: 1, gone: 0, moved: 1, unread: 0 });
  vi.mocked(engine.library).mockResolvedValue({ folders, tracks: tracks.slice(1) });
  tell('library-changed');
  await waitFor(() => {
    expect(useLibraryStore.getState().tracks).toHaveLength(2);
  });
  expect(useLibraryStore.getState().moves).toBe(1);
  stop();
});

it('shows what the analysis finds as it goes, and can pause it', async () => {
  useLibraryStore.setState({ paused: false, analysing: null });
  render(<LibraryPanel />);
  const stop = startLibrary();
  await waitFor(() => {
    expect(engine.scanLibrary).toHaveBeenCalled();
    expect(useLibraryStore.getState().scanning).toBeNull();
  });
  expect(engine.pauseAnalysis).toHaveBeenCalledWith(false);

  const report = (done: number, title: string, more: object) => {
    tell('library-analysis', {
      done,
      total: done === 3 ? 0 : 3,
      paused: false,
      track: { path: `C:/music/${title}.mp3`, bpm: null, key: null, unreadable: false, ...more },
    } satisfies AnalysisProgress);
  };
  report(1, 'Blue', { bpm: 124.02, key: { tonic: 9, minor: true } });
  // The library is asked for before it knows of this, and answers after.
  let answer: (contents: LibraryContents) => void = () => undefined;
  vi.mocked(engine.library).mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  const refreshed = refreshLibrary();
  report(2, 'Red', { unreadable: true });
  expect(await screen.findByText('124.0')).toBeDefined();
  expect(screen.getByText('2 of 3')).toBeDefined();
  await act(async () => {
    answer({ folders, tracks });
    await refreshed;
  });
  expect(screen.getByRole('img', { name: /could not be read/ })).toBeDefined();

  fireEvent.click(screen.getByRole('button', { name: 'Pause the analysis' }));
  expect(await screen.findByText('Analysis paused, 2 tracks left')).toBeDefined();
  expect(engine.pauseAnalysis).toHaveBeenLastCalledWith(true);
  fireEvent.click(screen.getByRole('button', { name: 'Analyse the rest' }));
  await screen.findByText('1 of 3');

  report(3, 'Green', { bpm: 90 });
  await screen.findByText('90.0');
  expect(screen.queryByRole('status')).toBeNull();
  stop();
});

it('lights what goes with the deck that is loaded, and can show only that', async () => {
  const minor = (tonic: number) => ({ tonic, minor: true });
  useLibraryStore.setState({
    tracks: tracks.map((t, i) => ({
      ...t,
      bpm: [124, 126, 90][i] ?? null,
      key: [minor(9), minor(4), minor(6)][i] ?? null,
    })),
  });
  render(<LibraryPanel />);
  expect(screen.queryByRole('group', { name: /go with/ })).toBeNull();
  act(() => {
    useTracksStore.setState({
      decks: { 0: { pending: false, track: { info: { path: 'C:/music/Blue.mp3' } } as never } },
    });
    useFactsStore.setState({
      decks: { 0: { tempo: { bpm: 124, beats: [], firstBar: 0 }, key: minor(9), loudness: null } },
    });
  });
  const hints = (row: RegExp) =>
    [...screen.getByRole('row', { name: row }).querySelectorAll('[data-deck-color][title]')].map(
      (hint) => hint.getAttribute('title'),
    );
  expect(hints(/Red/)).toEqual([
    'Can match the tempo of deck A',
    'One step round the wheel from deck A',
  ]);
  expect(hints(/Green/)).toEqual([]);
  expect(hints(/Blue/)).toEqual([]);

  const key = screen.getByRole('button', { name: 'Key 8A' });
  fireEvent.click(key);
  expect(key.getAttribute('aria-pressed')).toBe('true');
  await waitFor(() => {
    expect(shown()).toEqual(['Blue', 'Red']);
  });
});

it('filters by what is picked, says so while the row is closed, and clears', async () => {
  useLibraryStore.setState({
    tracks: tracks.map((t, i) => ({ ...t, bpm: [124, 126, null][i] ?? null })),
  });
  render(<LibraryPanel />);
  const button = screen.getByRole('button', { name: 'Filters' });
  fireEvent.click(button);
  const lowest = screen.getByRole('spinbutton', { name: 'Lowest BPM' });
  lowest.focus();
  fireEvent.change(lowest, { target: { value: '125' } });
  await waitFor(() => {
    expect(shown()).toEqual(['Red']);
  });
  fireEvent.keyDown(lowest, { key: 'Enter' });
  expect(document.activeElement).toBe(screen.getByRole('grid'));

  const artist = screen.getByRole('combobox', { name: 'Artist' });
  expect([...artist.children].map((o) => o.textContent)).toEqual([
    'Any artist',
    'Abe (1)',
    'Nina (1)',
    'Zed (1)',
  ]);
  artist.focus();
  fireEvent.change(artist, { target: { value: 'Nina' } });
  expect(document.activeElement).toBe(screen.getByRole('grid'));
  await screen.findByText(/No track matches/);
  fireEvent.click(button);
  expect(screen.queryByRole('group', { name: 'Filters' })).toBeNull();
  expect(button.textContent).toBe('Filters 2');
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  await waitFor(() => {
    expect(shown()).toHaveLength(3);
  });
});

it('rates with a click or the keys, and an older answer does not undo that', async () => {
  render(<LibraryPanel />);
  const row = screen.getByRole('row', { name: /Blue/ });
  const star = (n: number) => row.querySelector(`[data-star="${String(n)}"]`) ?? row;
  fireEvent.click(star(4));
  expect(engine.rateTrack).toHaveBeenLastCalledWith('C:/music/Blue.mp3', 4);
  expect(screen.getByRole('img', { name: '4 of 5 stars' })).toBeDefined();
  await act(() => refreshLibrary());
  expect(screen.getByRole('img', { name: '4 of 5 stars' })).toBeDefined();
  fireEvent.click(star(4));
  expect(engine.rateTrack).toHaveBeenLastCalledWith('C:/music/Blue.mp3', 0);

  useLibraryStore.setState({ selected: 2 });
  const grid = screen.getByRole('grid');
  fireEvent.keyDown(grid, { key: '5', code: 'Digit5', altKey: true });
  expect(engine.rateTrack).toHaveBeenLastCalledWith('C:/music/Red.mp3', 5);
  fireEvent.click(screen.getByRole('button', { name: 'Rating' }));
  expect(shown()[0]).toBe('Red');

  vi.mocked(engine.rateTrack).mockRejectedValueOnce('disk full');
  fireEvent.keyDown(grid, { key: '1', code: 'Digit1', altKey: true });
  await waitFor(() => {
    expect(toast.error).toHaveBeenCalled();
    expect(useLibraryStore.getState().tracks?.[1]?.stars).toBe(0);
  });
});

const inMusic = (...titles: string[]) => titles.map((title) => `C:/music/${title}.mp3`);

it('shows a crate in its own order, which the keys, a drag and the menu change', async () => {
  useCratesStore.setState({
    crates: [
      { id: 0, name: '', paths: [] },
      { id: 3, name: 'Friday', paths: inMusic('Red', 'Gone', 'Blue', 'Green') },
    ],
  });
  const friday = () => useCratesStore.getState().crates[1]?.paths;
  render(<LibraryPanel />);
  fireEvent.click(screen.getByRole('button', { name: /Friday/ }));
  await waitFor(() => {
    expect(shown()).toEqual(['Red', 'Blue', 'Green']);
  });
  expect(screen.getByText(/1 not here now/)).toBeDefined();
  const grid = screen.getByRole('grid');
  expect(document.activeElement).toBe(grid);

  const title = screen.getByRole('button', { name: 'Title' });
  const order = async (...titles: string[]) => {
    await waitFor(() => {
      expect(shown()).toEqual(titles);
    });
  };
  fireEvent.click(title);
  await order('Blue', 'Green', 'Red');
  fireEvent.click(title);
  await order('Red', 'Green', 'Blue');
  fireEvent.click(title);
  await order('Red', 'Blue', 'Green');

  fireEvent.keyDown(grid, { key: 'ArrowDown' });
  fireEvent.keyDown(grid, { key: 'ArrowDown', code: 'ArrowDown', altKey: true });
  await order('Blue', 'Red', 'Green');
  expect(friday()).toEqual(inMusic('Gone', 'Blue', 'Red', 'Green'));

  // Dragged to the top.
  const row = (name: RegExp) => screen.getByRole('row', { name });
  document.elementFromPoint = () => row(/Blue/);
  fireEvent.pointerDown(row(/Green/), { button: 0, clientX: 10, clientY: 90 });
  act(() => {
    const at = { bubbles: true, clientX: 10, clientY: 0, buttons: 1 };
    document.dispatchEvent(new MouseEvent('pointermove', at));
    document.dispatchEvent(new MouseEvent('pointerup', at));
  });
  await order('Green', 'Blue', 'Red');

  fireEvent.keyDown(grid, { key: 'Delete' });
  await order('Blue', 'Red');
  expect(selected()).toBe('Blue');
  fireEvent.keyDown(grid, { key: 'p', code: 'KeyP', altKey: true });
  expect(useCratesStore.getState().crates[0]?.paths).toEqual(inMusic('Blue'));

  fireEvent.contextMenu(row(/Red/));
  expect(useLibraryStore.getState().selected).toBe(2);
  fireEvent.click(await screen.findByRole('menuitem', { name: /Remove from Friday/ }));
  await order('Blue');
});

it('makes a crate that is named at once, and drops tracks on it', async () => {
  useCratesStore.setState({ crates: [{ id: 0, name: '', paths: [] }] });
  render(<LibraryPanel />);
  fireEvent.click(screen.getByRole('button', { name: 'New crate' }));
  const field = await screen.findByRole('textbox', { name: 'Name of the crate' });
  fireEvent.change(field, { target: { value: 'Late' } });
  fireEvent.blur(field);
  const crate = screen.getByRole('button', { name: 'Late' });
  expect(screen.getByText(/Nothing in here yet/)).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'All tracks' }));
  document.elementFromPoint = () => crate;
  await waitFor(() => {
    expect(shown()).toHaveLength(3);
  });
  fireEvent.pointerDown(screen.getByRole('row', { name: /Red/ }), {
    button: 0,
    clientX: 90,
    clientY: 90,
  });
  act(() => {
    const at = { bubbles: true, clientX: 10, clientY: 10, buttons: 1 };
    document.dispatchEvent(new MouseEvent('pointermove', at));
    document.dispatchEvent(new MouseEvent('pointerup', at));
  });
  expect(useCratesStore.getState().crates[1]?.paths).toEqual(inMusic('Red'));
});
