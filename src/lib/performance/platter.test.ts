import { describe, expect, it } from 'vitest';
import { platterAngle, SECONDS_PER_TURN } from './platter';

describe('platterAngle', () => {
  it('turns once per 1.8 seconds of audio and wraps', () => {
    expect(SECONDS_PER_TURN).toBeCloseTo(1.8);
    expect(platterAngle(0, 48_000)).toBe(0);
    expect(platterAngle(0.45 * 48_000, 48_000)).toBeCloseTo(Math.PI / 2);
    expect(platterAngle(1.8 * 48_000 * 3 + 0.9 * 48_000, 48_000)).toBeCloseTo(Math.PI);
  });
});
