import { describe, expect, it } from 'vitest';
import { effectiveCrossfader, glide, sideEnd } from './crossfader';

describe('effectiveCrossfader', () => {
  it('rest open: sits at rest, a held cut silences the focused deck', () => {
    expect(effectiveCrossfader({ rest: 0.2, mode: 'open', cut: false, focusSide: 'a' })).toBe(0.2);
    expect(effectiveCrossfader({ rest: 0.2, mode: 'open', cut: true, focusSide: 'a' })).toBe(1);
    expect(effectiveCrossfader({ rest: -0.4, mode: 'open', cut: true, focusSide: 'b' })).toBe(-1);
  });

  it('rest closed: focused deck silent until a cut opens it', () => {
    expect(effectiveCrossfader({ rest: 0, mode: 'closed', cut: false, focusSide: 'a' })).toBe(1);
    expect(effectiveCrossfader({ rest: 0, mode: 'closed', cut: true, focusSide: 'a' })).toBe(-1);
    expect(effectiveCrossfader({ rest: 0, mode: 'closed', cut: false, focusSide: 'b' })).toBe(-1);
    expect(effectiveCrossfader({ rest: 0, mode: 'closed', cut: true, focusSide: 'b' })).toBe(1);
  });

  it('a Thru deck ignores cuts and keeps the resting position', () => {
    for (const mode of ['open', 'closed'] as const) {
      expect(effectiveCrossfader({ rest: 0.3, mode, cut: true, focusSide: 'thru' })).toBe(0.3);
    }
    expect(sideEnd('thru')).toBeNull();
  });
});

describe('glide', () => {
  it('moves at the given speed and stops at the ends', () => {
    expect(glide(0, 1, 250)).toBeCloseTo(0.5);
    expect(glide(0.9, 1, 250)).toBe(1);
    expect(glide(-0.9, -1, 250)).toBe(-1);
  });
});
