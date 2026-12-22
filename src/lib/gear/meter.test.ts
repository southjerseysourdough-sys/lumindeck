import { expect, it } from 'vitest';
import { litSegments, METER_STEPS, segmentTone } from './meter';

it('lights segments by level, with red only at full scale', () => {
  expect(litSegments(0)).toBe(0);
  expect(litSegments(Number.NaN)).toBe(0);
  expect(litSegments(1)).toBe(METER_STEPS.length);
  expect(litSegments(10 ** (-18.01 / 20))).toBe(METER_STEPS.indexOf(-18));
  expect(litSegments(10 ** (-17.99 / 20))).toBe(METER_STEPS.indexOf(-18) + 1);
  expect(METER_STEPS.filter((s) => segmentTone(s) === 'clip')).toHaveLength(1);
});
