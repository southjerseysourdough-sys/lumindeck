import { expect, it } from 'vitest';
import { formatTrim, matchingTrim } from './loudness';

it('brings tracks to one level within the reach of the trim', () => {
  expect(matchingTrim(-8.52)).toBe(-2.5);
  expect(matchingTrim(-14)).toBe(3);
  expect(matchingTrim(-11.02)).toBe(0);
  expect(matchingTrim(-40)).toBe(12);
  expect(matchingTrim(5)).toBe(-12);
  expect([-2.5, 0, 3].map(formatTrim)).toEqual(['−2.5', '0.0', '+3.0']);
});
