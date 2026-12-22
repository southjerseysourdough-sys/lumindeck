import { expect, it } from 'vitest';
import { keyFit, tempoFits } from './harmony';
import { WHEEL } from './filter';
import { formatKey } from '@/lib/performance/key';

const names = (tonic: number, minor: boolean) =>
  WHEEL.filter((key) => keyFit(key, { tonic, minor })).map((key) => formatKey(key, 'camelot'));

it('finds the neighbours on the wheel, also across its top', () => {
  expect(names(9, true)).toEqual(['7A', '8A', '8B', '9A']);
  // E major is 12B.
  expect(names(4, false)).toEqual(['1B', '11B', '12A', '12B']);
  expect(keyFit({ tonic: 0, minor: false }, { tonic: 9, minor: true })).toBe('relative');
  expect(keyFit({ tonic: 4, minor: true }, { tonic: 9, minor: true })).toBe('next');
  expect(keyFit({ tonic: 9, minor: true }, { tonic: 9, minor: true })).toBe('same');
});

it('reaches a tempo with the narrow pitch range, also at half and double time', () => {
  expect(tempoFits(120, 129.6)).toBe(true);
  expect(tempoFits(120, 130)).toBe(false);
  expect(tempoFits(120, 110.4)).toBe(true);
  expect(tempoFits(120, 110)).toBe(false);
  expect(tempoFits(87, 174)).toBe(true);
  expect(tempoFits(174, 87)).toBe(true);
});
