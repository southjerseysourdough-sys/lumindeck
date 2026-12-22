import { expect, it } from 'vitest';
import { filterCutoffHz, formatFilter, sweepFilter } from './filter';

it('names the side and cutoff', () => {
  expect(formatFilter(0)).toBe('Off');
  expect(formatFilter(-1)).toBe('LP 60 Hz');
  expect(formatFilter(1)).toBe('HP 10.0 kHz');
  expect(formatFilter(-0.5)).toBe('LP 1.1 kHz');
  expect(filterCutoffHz(0.5)).toBeCloseTo(447.2, 1);
});

it('sweeps to the end stops and lands on the centre on the way back', () => {
  expect(sweepFilter(0, -1, 100)).toBeCloseTo(-0.085);
  expect(sweepFilter(-0.99, -1, 1000)).toBe(-1);
  expect(sweepFilter(-0.05, 1, 100)).toBe(0);
  expect(sweepFilter(0.05, -1, 100)).toBe(0);
  expect(sweepFilter(0, 1, 100)).toBeCloseTo(0.085);
});
