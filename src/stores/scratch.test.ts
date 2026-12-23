import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import type { DeckSnapshot } from '@/lib/engine/types';
import { useEngineStore } from './engine';
import { usePerformanceStore } from './performance';
import { usePlatterStore } from './platter';
import { HAND_OFF_MS, startScratchSync } from './scratch';

vi.mock('@/lib/engine/client', () => ({
  engine: {
    scratchPush: vi.fn(() => Promise.resolve(null)),
    scratchRelease: vi.fn(() => Promise.resolve(null)),
  },
  errorMessage: String,
}));

const deck = (playing: boolean) => ({ trackId: 1, playing, reverse: false }) as DeckSnapshot;
const { pressScratch, releaseScratch, grab, letGo } = usePerformanceStore.getState();
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  useEngineStore.setState({ decks: [deck(true), deck(false)] });
  stop = startScratchSync();
});

afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.clearAllMocks();
  usePerformanceStore.setState(usePerformanceStore.getInitialState());
  usePlatterStore.getState().reset();
  useEngineStore.setState({ decks: [] });
});

it('follows the latest key, both ways, and stays on the record between two keys', () => {
  usePlatterStore.getState().change({ keySpeed: 2 });
  pressScratch('ArrowLeft', -1, 0);
  pressScratch('ArrowRight', 1, 0);
  releaseScratch('ArrowRight');
  expect(vi.mocked(engine.scratchPush).mock.calls).toEqual([
    [0, -2],
    [0, 2],
    [0, -2],
  ]);
  releaseScratch('ArrowLeft');
  expect(engine.scratchPush).toHaveBeenLastCalledWith(0, 0);
  vi.advanceTimersByTime(HAND_OFF_MS - 1);
  pressScratch('ArrowRight', 1, 0);
  vi.advanceTimersByTime(HAND_OFF_MS * 2);
  expect(engine.scratchPush).toHaveBeenLastCalledWith(0, 2);
  expect(engine.scratchRelease).not.toHaveBeenCalled();
});

it('runs from a stroke ahead into the music, and comes to rest on a stopped deck', () => {
  pressScratch('ArrowRight', 1, 0);
  releaseScratch('ArrowRight');
  expect(engine.scratchPush).toHaveBeenCalledTimes(1);
  expect(vi.mocked(engine.scratchRelease).mock.calls).toEqual([[0]]);

  pressScratch('ArrowRight', 1, 1);
  releaseScratch('ArrowRight');
  expect(engine.scratchPush).toHaveBeenLastCalledWith(1, 0);
  expect(engine.scratchRelease).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(HAND_OFF_MS);
  expect(engine.scratchRelease).toHaveBeenLastCalledWith(1);
});

it('leaves the record to the mouse', () => {
  pressScratch('ArrowLeft', -1, 0);
  grab(0);
  expect(usePerformanceStore.getState().heldScratches).toEqual([]);
  pressScratch('ArrowRight', 1, 0);
  vi.advanceTimersByTime(HAND_OFF_MS * 2);
  expect(engine.scratchPush).toHaveBeenCalledTimes(1);
  expect(engine.scratchRelease).not.toHaveBeenCalled();
  letGo();
  // Also while the hand was about to leave.
  pressScratch('ArrowLeft', -1, 0);
  releaseScratch('ArrowLeft');
  grab(0);
  vi.advanceTimersByTime(HAND_OFF_MS * 2);
  expect(engine.scratchRelease).not.toHaveBeenCalled();
});

it('lets go of everything with Escape and when it ends', () => {
  pressScratch('ArrowLeft', -1, 0);
  pressScratch('Numpad6', 1, 1);
  usePerformanceStore.getState().releaseAll();
  vi.advanceTimersByTime(HAND_OFF_MS);
  expect(vi.mocked(engine.scratchRelease).mock.calls).toEqual([[0], [1]]);
  pressScratch('ArrowLeft', -1, 0);
  stop();
  expect(engine.scratchRelease).toHaveBeenCalledTimes(3);
});
