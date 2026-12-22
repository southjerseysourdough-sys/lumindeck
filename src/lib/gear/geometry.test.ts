import { describe, expect, it } from 'vitest';
import { ARM, armAngle, GROOVE, PLATTER } from './geometry';

function stylusRadius(angle: number): number {
  const x = ARM.x + Math.cos(angle) * ARM.length;
  const y = ARM.y + Math.sin(angle) * ARM.length;
  return Math.hypot(x - PLATTER.x, y - PLATTER.y);
}

describe('tonearm geometry', () => {
  it('puts the stylus in the lead-in at the start and near the label at the end', () => {
    expect(stylusRadius(armAngle(0))).toBeCloseTo(GROOVE.outer);
    expect(stylusRadius(armAngle(1))).toBeCloseTo(GROOVE.inner);
    expect(stylusRadius(armAngle(0.5))).toBeCloseTo((GROOVE.outer + GROOVE.inner) / 2);
  });

  it('stays on the groove for out of range progress and parks clear of the platter', () => {
    expect(armAngle(-1)).toBe(armAngle(0));
    expect(armAngle(2)).toBe(armAngle(1));
    expect(stylusRadius(ARM.parked)).toBeGreaterThan(PLATTER.rim + 8);
  });
});
