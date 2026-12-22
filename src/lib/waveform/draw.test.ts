import { expect, it, vi } from 'vitest';
import { drawGrid, firstBeatFrom } from './draw';

it('finds the first beat on screen', () => {
  const beats = [0.5, 1, 1.5, 2];
  expect([-1, 0.5, 0.6, 2, 2.1].map((t) => firstBeatFrom(beats, t))).toEqual([0, 0, 1, 3, 4]);
  expect(firstBeatFrom([], 1)).toBe(0);
});

it('draws only the beats in view, at their place, with tabs on each bar', () => {
  const fillRect = vi.fn();
  const ctx = { fillRect, fillStyle: '' } as unknown as CanvasRenderingContext2D;
  const beats = Array.from({ length: 100 }, (_, n) => n * 0.5);
  // Two seconds across 200 px, around second 10: beats 18 to 22.
  const view = { width: 200, height: 50, centreSeconds: 10, secondsPerPixel: 0.01 };
  drawGrid(ctx, { bpm: 120, beats, firstBar: 0 }, view, 1);
  const calls = fillRect.mock.calls as [number, number, number, number][];
  const lines = calls.filter((call) => call[3] === 50).map((call) => call[0]);
  expect(lines.map(Math.round)).toEqual([0, 50, 100, 150, 200].map((x) => Math.round(x - 0.5)));
  // Beat 20 starts a bar and sits under the playhead: a tab above and below.
  expect(calls.filter((call) => call[3] !== 50).map((call) => call[0] + call[2] / 2)).toEqual([
    100, 100,
  ]);
});
