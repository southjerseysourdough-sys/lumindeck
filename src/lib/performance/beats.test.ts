import { describe, expect, it } from 'vitest';
import { beatAt, formatBeats, loopFrom, secondsAt, snapToBeat, stepBeats } from './beats';

/** Half a second apart, then a little slower, as a hand-played track might be. */
const BEATS = [0.25, 0.75, 1.25, 1.75, 2.25, 2.85, 3.45];

describe('the beat grid', () => {
  it('counts beats with fractions and goes on past both ends', () => {
    expect(beatAt(BEATS, 0.75)).toBeCloseTo(1);
    expect(beatAt(BEATS, 1.5)).toBeCloseTo(2.5);
    expect(beatAt(BEATS, 0)).toBeCloseTo(-0.5);
    expect(beatAt(BEATS, 4.05)).toBeCloseTo(7);
    for (const beat of [-0.5, 0, 1.125, 4.5, 6, 9]) {
      expect(beatAt(BEATS, secondsAt(BEATS, beat))).toBeCloseTo(beat);
    }
  });

  it('starts a loop on the beat for an early and a late press', () => {
    for (const press of [0.7, 0.82]) {
      const loop = loopFrom(BEATS, press, 2);
      expect(loop?.start).toBeCloseTo(0.75);
      expect(loop?.end).toBeCloseTo(1.75);
    }
    const short = loopFrom(BEATS, 1.36, 1 / 4);
    expect(short?.start).toBeCloseTo(1.375);
    expect(short?.end).toBeCloseTo(1.5);
    expect(loopFrom(BEATS, 0, 1)?.start).toBeCloseTo(0.25);
    expect(loopFrom([], 1, 4)).toBeNull();
    const exact = loopFrom(BEATS, 0.6, 2, { snap: false });
    expect(exact?.start).toBeCloseTo(0.6);
    expect(exact?.end).toBeCloseTo(1.6);
    // In reverse it lies behind the press.
    const back = loopFrom(BEATS, 2.3, 2, { reverse: true });
    expect(back?.start).toBeCloseTo(1.25);
    expect(back?.end).toBeCloseTo(2.25);
    expect(loopFrom(BEATS, 0.3, 4, { reverse: true })?.start).toBeGreaterThanOrEqual(0);
  });

  it('snaps to a beat only where there are beats', () => {
    expect(snapToBeat(BEATS, 1.1)).toBeCloseTo(1.25);
    expect(snapToBeat(undefined, 1.1)).toBe(1.1);
  });

  it('halves and doubles from an eighth to 32', () => {
    expect(stepBeats(4, 1)).toBe(8);
    expect(stepBeats(1, -1)).toBe(0.5);
    expect(stepBeats(32, 1)).toBe(32);
    expect(stepBeats(1 / 8, -1)).toBe(1 / 8);
    expect([1 / 8, 0.5, 16].map(formatBeats)).toEqual(['1/8', '1/2', '16']);
    // A loop set by hand can have any length.
    expect(formatBeats(stepBeats(3, -1))).toBe('1.5');
  });
});
