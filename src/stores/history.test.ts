import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import contract from '@/lib/ipc-contract.json';
import { engine } from '@/lib/engine/client';
import type { DeckSnapshot, LibraryTrack, MixerSnapshot } from '@/lib/engine/types';
import { asRows } from '@/lib/library/view';
import { PREPARE, useCratesStore } from '@/stores/crates';
import { useEngineStore } from '@/stores/engine';
import { forgetPlay, playedTonight, startHistory, useHistoryStore } from '@/stores/history';
import { useTracksStore } from '@/stores/tracks';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/lib/engine/client', () => ({
  engine: {
    fillCrate: vi.fn(() => Promise.resolve(null)),
    addPlay: vi.fn((path: string, title: string, artist: string | null) =>
      Promise.resolve({ id: 1, path, title, artist, at: Date.now() / 1000 }),
    ),
    removePlay: vi.fn(() => Promise.resolve(null)),
  },
  errorMessage: String,
}));

const base = contract.engineEvent.mixer as unknown as MixerSnapshot;
const [channel] = base.channels as [MixerSnapshot['channels'][number]];
const load = (path: string, durationSeconds: number | null, trackId: number) => {
  const track = { trackId, info: { path, title: path, artist: 'Nina', durationSeconds } };
  useTracksStore.setState({ decks: { 0: { pending: false, track: track as never } } });
};
/** Lets the deck run for some seconds, with a report every 100 ms. */
const run = (seconds: number, mixer: Partial<MixerSnapshot> = {}, deck = {}) => {
  const trackId = useTracksStore.getState().decks[0]?.track?.trackId;
  for (let i = 0; i < seconds * 10; i += 1) {
    vi.advanceTimersByTime(100);
    useEngineStore.setState({
      decks: [{ trackId, playing: true, previewing: false, ...deck } as DeckSnapshot],
      mixer: { ...base, crossfader: 0, channels: [{ ...channel, fader: 1, side: 'a' }], ...mixer },
    });
  }
};
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  useHistoryStore.setState({ plays: [] });
  useCratesStore.setState({ crates: [{ id: PREPARE, name: '', paths: ['a', 'b'] }] });
  stop = startHistory();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.clearAllMocks();
  useTracksStore.setState({ decks: {} });
});

it('notes a track once it was heard for a while, and takes it off the list of what is next', async () => {
  load('a', 200, 1);
  run(40, { crossfader: 1 });
  run(40, { masterDb: -60 });
  run(40, { channels: [{ ...channel, fader: 0, side: 'a' }] });
  run(40, {}, { previewing: true });
  run(29);
  expect(engine.addPlay).not.toHaveBeenCalled();
  run(2);
  expect(engine.addPlay).toHaveBeenCalledWith('a', 'a', 'Nina');
  expect(useCratesStore.getState().crates[0]?.paths).toEqual(['b']);
  // Another output gives it a new number; it is still the same play.
  load('a', 200, 7);
  run(60);
  expect(engine.addPlay).toHaveBeenCalledTimes(1);
  load('short', 10, 8);
  run(6);
  expect(engine.addPlay).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(0);
  expect(playedTonight(useHistoryStore.getState().plays)).toEqual(new Set(['a', 'short']));
  await forgetPlay(1);
  expect(useHistoryStore.getState().plays).toEqual([]);
});

it('only calls it tonight for some hours', () => {
  const play = { id: 1, path: 'a', title: 'a', artist: null };
  const now = Date.now() / 1000;
  expect(playedTonight([{ ...play, at: now - 9 * 3600 }]).size).toBe(0);
  expect(playedTonight([{ ...play, at: now - 7 * 3600 }]).size).toBe(1);
});

it('gives every play a row, also of a track that is gone', () => {
  const known = { id: 4, path: 'a', title: 'New name', bpm: 120 } as LibraryTrack;
  const play = { title: 'Old name', artist: null };
  const rows = asRows(
    [known],
    [
      { ...play, id: 9, path: 'a', at: 50 },
      { ...play, id: 8, path: 'gone', at: 40 },
      { ...play, id: 7, path: 'a', at: 30 },
    ],
  );
  expect(rows.map((r) => [r.id, r.title, r.bpm, r.added])).toEqual([
    [-9, 'New name', 120, 50],
    [-8, 'Old name', null, 40],
    [-7, 'New name', 120, 30],
  ]);
});
