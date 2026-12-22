import { expect, it } from 'vitest';
import type { LibraryTrack } from '@/lib/engine/types';
import { countFilters, filterTracks, namesOf, NO_FILTERS, WHEEL, type Filters } from './filter';
import type { MixReference } from './harmony';

const DAY = 86_400;
const now = Date.now() / 1000;
const track = (title: string, more: Partial<LibraryTrack>): LibraryTrack => ({
  id: 0,
  path: title,
  title,
  artist: null,
  album: null,
  genre: null,
  seconds: null,
  added: now,
  bpm: null,
  key: null,
  unreadable: false,
  stars: 0,
  ...more,
});
const tracks = [
  track('a', {
    bpm: 123.96,
    key: { tonic: 9, minor: true },
    artist: 'Moby',
    genre: 'House',
    stars: 3,
  }),
  track('b', {
    bpm: 90,
    key: { tonic: 0, minor: false },
    artist: 'moby',
    stars: 5,
    added: now - 3 * DAY,
  }),
  track('c', { bpm: 62, key: { tonic: 6, minor: false }, genre: 'house', added: now - 400 * DAY }),
  track('d', {}),
];
const deck: MixReference = { deck: 0, key: { tonic: 9, minor: true }, bpm: 124 };
const left = (filters: Partial<Filters>, reference: MixReference | null = deck) =>
  filterTracks(tracks, { ...NO_FILTERS, ...filters }, reference)
    .map((t) => t.title)
    .join('');

it('keeps what goes with the deck, and everything while that is not known', () => {
  expect(left({ fitsKey: true })).toBe('ab');
  expect(left({ fitsTempo: true })).toBe('ac');
  expect(left({ fitsKey: true, fitsTempo: true })).toBe('a');
  expect(left({ fitsKey: true, fitsTempo: true }, null)).toBe('abcd');
  expect(left({ fitsKey: true, fitsTempo: true }, { ...deck, key: null })).toBe('ac');
});

it('filters by tempo as shown, key, name and date', () => {
  expect(filterTracks(tracks, NO_FILTERS, deck)).toBe(tracks);
  expect(left({ bpmFrom: 124 })).toBe('a');
  expect(left({ bpmTo: 90 })).toBe('bc');
  expect(left({ bpmFrom: 80, bpmTo: 100 })).toBe('b');
  expect(left({ key: { tonic: 0, minor: false } })).toBe('b');
  expect(left({ artist: 'Moby' })).toBe('ab');
  expect(left({ genre: 'House', bpmTo: 100 })).toBe('c');
  expect(left({ days: 1 })).toBe('ad');
  expect(left({ days: 7 })).toBe('abd');
  expect(left({ stars: 3 })).toBe('ab');
  expect(left({ stars: 4 })).toBe('b');
});

it('counts a BPM range once, and leaves out what the deck decides', () => {
  expect(countFilters({ ...NO_FILTERS, fitsKey: true })).toBe(0);
  expect(countFilters({ ...NO_FILTERS, bpmFrom: 1, bpmTo: 2, genre: 'House' })).toBe(2);
});

it('lists every name once, and the keys round the wheel', () => {
  expect(namesOf(tracks, 'artist')).toEqual([{ name: 'Moby', count: 2 }]);
  expect(WHEEL).toHaveLength(24);
  expect(WHEEL[14]).toEqual({ tonic: 9, minor: true });
});
