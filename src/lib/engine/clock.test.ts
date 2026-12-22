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
  loopStart: 0,
  loopEnd: 0,
  looping: false,
  lapped: false,
  reverse: false,
  sync: false,
  following: false,
  leading: false,
};

describe('a looping deck', () => {
  const deck = { ...base, playing: true, rate: 1, sampleRate: 1000, framesTotal: 90_000 };
  const loop = { ...deck, looping: true, loopStart: 2000, loopEnd: 3000, engineTimeNs: 1e9 };

  it('comes round instead of running on', () => {
    const at = (ms: number) => predictPosition({ ...loop, position: 2990 }, 1e9 + ms * 1e6);
    expect(at(5)).toBeCloseTo(2995);
    expect(at(40)).toBeCloseTo(2030);
  });

  it('still hears the end of the last round just after the start', () => {
    const early = { ...loop, position: 2010 };
    expect(predictPosition({ ...early, lapped: true }, 1e9 - 30e6)).toBeCloseTo(2980);
    // On the first round it is what came before the loop.
    expect(predictPosition(early, 1e9 - 30e6)).toBeCloseTo(1980);
  });

  it('comes round the other way in reverse', () => {
    const back = { ...loop, position: 2010, rate: -1, reverse: true };
    expect(predictPosition(back, 1e9 + 30e6)).toBeCloseTo(2980);
    // The engine has just gone round, but the start is still to be heard.
    expect(predictPosition({ ...back, position: 2990 }, 1e9 - 30e6)).toBeCloseTo(2020);
  });
});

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
