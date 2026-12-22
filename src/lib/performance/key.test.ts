import { expect, it } from 'vitest';
import { formatKey, transpose } from './key';

const major = (tonic: number) => ({ tonic, minor: false });
const minor = (tonic: number) => ({ tonic, minor: true });

it('names keys on the wheel and in notes', () => {
  // The keys of the generated test tracks.
  const known = [
    [major(0), '8B', 'C'],
    [major(7), '9B', 'G'],
    [major(3), '5B', 'E♭'],
    [minor(9), '8A', 'Am'],
    [minor(6), '11A', 'F♯m'],
    [minor(2), '7A', 'Dm'],
  ] as const;
  for (const [key, camelot, standard] of known) {
    expect(formatKey(key, 'camelot')).toBe(camelot);
    expect(formatKey(key, 'standard')).toBe(standard);
  }
});

it('gives all 24 keys their own place', () => {
  const all = Array.from({ length: 12 }, (_, tonic) => [major(tonic), minor(tonic)]).flat();
  expect(new Set(all.map((key) => formatKey(key, 'camelot'))).size).toBe(24);
  expect(new Set(all.map((key) => formatKey(key, 'standard'))).size).toBe(24);
});

it('follows a key shift in both directions', () => {
  expect(transpose(minor(9), 3)).toEqual(minor(0));
  expect(transpose(major(0), -1)).toEqual(major(11));
  expect(transpose(major(5), -12)).toEqual(major(5));
});
