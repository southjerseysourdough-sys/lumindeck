import { describe, expect, it } from 'vitest';
import { ClockSync, predictPosition } from './clock';
import type { DeckSnapshot } from './types';

const base: DeckSnapshot = {
  trackId: 1,
  playing: true,
  position: 48_000,
  rate: 1,
  framesReady: 480_000,
  framesTotal: 480_000,
  loading: false,
  engineTimeNs: 1_000_000_000,
  sampleRate: 48_000,
  pitch: 1,
  keyLock: false,
  keyShift: 0,
  cue: 0,
  previewing: false,
};

describe('ClockSync', () => {
  it('uses the smallest observed offset', () => {
    const clock = new ClockSync();
    clock.observe(1_000_000_000, 5_003); // 3 ms delay
    clock.observe(1_016_000_000, 5_017); // 1 ms delay
    clock.observe(1_032_000_000, 5_040); // 8 ms delay
    // Best offset: 5017 - 1016 = 4001 ms.
    expect(clock.engineNs(5_001)).toBeCloseTo(1_000_000_000, 0);
  });

  it('is not ready until it has a sample', () => {
    const clock = new ClockSync();
    expect(clock.ready).toBe(false);
    clock.observe(0, 10);
    expect(clock.ready).toBe(true);
  });

  it('forgets samples outside the window', () => {
    const clock = new ClockSync(2);
    clock.observe(0, 1); // offset 1 (oldest, will drop)
    clock.observe(0, 5);
    clock.observe(0, 6);
    expect(clock.engineNs(5)).toBeCloseTo(0, 0);
  });
});

describe('predictPosition', () => {
  it('advances at the snapshot rate', () => {
    expect(predictPosition(base, 1_500_000_000)).toBeCloseTo(72_000, 6);
  });

  it('holds still when stopped', () => {
    expect(predictPosition({ ...base, rate: 0 }, 9_000_000_000)).toBe(48_000);
  });

  it('extrapolates backwards for times before the snapshot', () => {
    expect(predictPosition(base, 900_000_000)).toBeCloseTo(43_200, 6);
  });

  it('clamps to the track', () => {
    expect(predictPosition(base, 100_000_000_000)).toBe(480_000);
    expect(predictPosition({ ...base, position: 0 }, 0)).toBe(0);
  });
});
