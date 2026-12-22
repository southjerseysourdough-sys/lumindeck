import { expect, it } from 'vitest';
import { NUDGE_LIMIT, NUDGE_SHARE, NudgeMeter } from './nudge';

/** Bends of a hand that moves `perFrame` seconds in each of `frames` frames, then rests. */
function pull(perFrame: number, frames: number): number[] {
  const meter = new NudgeMeter(0);
  return Array.from({ length: 100 }, (_, n) => {
    if (n < frames) meter.move(perFrame);
    return meter.read((n + 1) * 10);
  });
}

it('bends by how fast the hand moves and ends when it rests', () => {
  const bends = pull(0.01, 50);
  expect(bends[49]).toBeCloseTo(NUDGE_SHARE, 3);
  expect(bends[99]).toBe(0);
  // Together they shift the deck by a fixed share of the way the hand went.
  const shift = bends.reduce((sum, bend) => sum + bend * 0.01, 0);
  expect(shift).toBeCloseTo(50 * 0.01 * NUDGE_SHARE, 3);
  expect(Math.min(...pull(-0.01, 50))).toBeCloseTo(-NUDGE_SHARE, 3);
});

it('has a limit', () => {
  expect(Math.max(...pull(1, 50))).toBe(NUDGE_LIMIT);
});
