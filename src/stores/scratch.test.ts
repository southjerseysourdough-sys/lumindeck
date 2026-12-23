import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import { usePerformanceStore } from './performance';
import { usePlatterStore } from './platter';
import { startScratchSync } from './scratch';

vi.mock('@/lib/engine/client', () => ({
  engine: { scratchStroke: vi.fn(() => Promise.resolve(null)) },
  errorMessage: String,
}));

const { pressScratch, releaseScratch, grab, letGo } = usePerformanceStore.getState();
const strokes = () => vi.mocked(engine.scratchStroke).mock.calls;
let stop: () => void;

beforeEach(() => {
  stop = startScratchSync();
});

afterEach(() => {
  stop();
  vi.clearAllMocks();
  usePerformanceStore.setState(usePerformanceStore.getInitialState());
  usePlatterStore.getState().reset();
});

it('follows the latest key and goes back when the last one comes up', () => {
  usePlatterStore.getState().change({ strokeLength: 0.4, strokeSpeed: 4 });
  pressScratch('ArrowLeft', -1, 0);
  pressScratch('ArrowRight', 1, 0);
  releaseScratch('ArrowRight');
  releaseScratch('ArrowLeft');
  expect(strokes().map(([deck, seconds]) => [deck, seconds])).toEqual([
    [0, -0.4],
    [0, 0.4],
    [0, -0.4],
    [0, 0],
  ]);
  for (const [, , time] of strokes()) expect(time).toBeCloseTo(0.15);
});

it('makes one stroke for two keys that go the same way', () => {
  pressScratch('ArrowLeft', -1, 0);
  pressScratch('Numpad4', -1, 0);
  releaseScratch('ArrowLeft');
  expect(strokes()).toHaveLength(1);
});

it('leaves the record to the mouse', () => {
  pressScratch('ArrowLeft', -1, 0);
  grab(0);
  expect(usePerformanceStore.getState().heldScratches).toEqual([]);
  pressScratch('ArrowRight', 1, 0);
  letGo();
  expect(strokes()).toHaveLength(1);
});

it('brings every record back with Escape and when it ends', () => {
  pressScratch('ArrowLeft', -1, 0);
  pressScratch('Numpad6', 1, 1);
  usePerformanceStore.getState().releaseAll();
  expect(
    strokes()
      .slice(2)
      .map(([deck, seconds]) => [deck, seconds]),
  ).toEqual([
    [0, 0],
    [1, 0],
  ]);
  pressScratch('ArrowLeft', -1, 0);
  stop();
  expect(strokes().at(-1)?.slice(0, 2)).toEqual([0, 0]);
});
