import { describe, expect, it } from 'vitest';
import { clampPercent, formatPercent, heldPitch, readRatio, toPercent, toRatio } from './pitch';

describe('pitch', () => {
  it('combines the speed switch and the fader into one motor ratio', () => {
    expect(toRatio(33, 0)).toBe(1);
    expect(toRatio(45, 0)).toBeCloseTo(1.35);
    expect(toRatio(33, -8)).toBeCloseTo(0.92);
    // The widest setting stays inside the engine's limit of 2.1.
    expect(toRatio(45, 50)).toBeLessThan(2.1);
  });

  it('round-trips fader positions without drift', () => {
    for (const speed of [33, 45] as const) {
      for (const percent of [-50, -7.98, 0, 0.02, 3.34, 16]) {
        expect(toPercent(speed, toRatio(speed, percent))).toBe(percent);
      }
    }
  });

  it('reads switch positions back from a running engine', () => {
    expect(readRatio(1)).toEqual({ speed: 33, range: 8 });
    expect(readRatio(1.35)).toEqual({ speed: 45, range: 8 });
    expect(readRatio(0.88)).toEqual({ speed: 33, range: 16 });
    expect(readRatio(0.6)).toEqual({ speed: 33, range: 50 });
  });

  it('clamps to the range and prints a signed value', () => {
    expect(clampPercent(12, 8)).toBe(8);
    expect(clampPercent(-60, 50)).toBe(-50);
    expect(formatPercent(0)).toBe('0.00');
    expect(formatPercent(2.5)).toBe('+2.50');
    expect(formatPercent(-0.02)).toBe('−0.02');
  });
});

describe('heldPitch', () => {
  it('steps once for a tap, then runs while held, and stops at the end of the range', () => {
    expect(heldPitch(1, 1, 0, 8)).toBe(1.02);
    expect(heldPitch(1, -1, 300, 8)).toBe(0.98);
    expect(heldPitch(0, 1, 1350, 8)).toBeCloseTo(1.22, 1);
    expect(heldPitch(7.99, 1, 0, 8)).toBe(8);
    expect(heldPitch(0, -1, 60_000, 16)).toBe(-16);
  });
});
