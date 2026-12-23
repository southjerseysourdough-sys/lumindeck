import { expect, it } from 'vitest';
import { countFrames } from './frames';

it('counts the refreshes without a new picture, at any refresh rate', () => {
  for (const refresh of [1000 / 60, 1000 / 144]) {
    const times = Array.from({ length: 100 }, (_, i) => i * refresh + (i % 3) * 0.4);
    expect(countFrames(times).dropped).toBe(0);
    // Two are missing in one place and one in another.
    const gaps = times.filter((_, i) => i !== 20 && i !== 21 && i !== 60);
    const { drawn, dropped, worstMs } = countFrames(gaps);
    expect([drawn, dropped]).toEqual([97, 3]);
    expect(worstMs).toBeCloseTo(3 * refresh, 0);
  }
});

it('says nothing about too few frames', () => {
  expect(countFrames([])).toEqual({ drawn: 0, dropped: 0, worstMs: 0 });
  expect(countFrames([5]).dropped).toBe(0);
});
