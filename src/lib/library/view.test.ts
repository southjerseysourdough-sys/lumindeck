import { expect, it } from 'vitest';
import type { LibraryTrack } from '@/lib/engine/types';
import { viewTracks, wheelPlace, type SortBy } from './view';

let id = 0;
const track = (title: string, more: Partial<LibraryTrack> = {}): LibraryTrack => ({
  id: (id += 1),
  path: `C:/${title}.mp3`,
  title,
  artist: null,
  album: null,
  genre: null,
  seconds: null,
  added: id,
  bpm: null,
  key: null,
  unreadable: false,
  stars: 0,
  ...more,
});

const tracks = [
  track('Track 10', { artist: 'Beyoncé', bpm: 128, key: { tonic: 9, minor: true } }),
  track('Track 9', { artist: 'moby', genre: 'House', key: { tonic: 0, minor: false } }),
  track('Alpha', { bpm: 96.5, key: { tonic: 4, minor: true } }),
];
const titles = (search: string, by: SortBy = 'title', descending = false) =>
  viewTracks(tracks, search, { by, descending }).map((t) => t.title);

it('finds every word anywhere, whatever the case and accents', () => {
  expect(titles('beyonce')).toEqual(['Track 10']);
  expect(titles('  HOUSE track ')).toEqual(['Track 9']);
  expect(titles('house alpha')).toEqual([]);
  expect(titles('')).toHaveLength(3);
});

it('sorts numbers as numbers and leaves tracks without a value at the end', () => {
  expect(titles('')).toEqual(['Alpha', 'Track 9', 'Track 10']);
  expect(titles('', 'artist')).toEqual(['Track 10', 'Track 9', 'Alpha']);
  expect(titles('', 'bpm')).toEqual(['Alpha', 'Track 10', 'Track 9']);
  expect(titles('', 'bpm', true)).toEqual(['Track 10', 'Alpha', 'Track 9']);
  expect(titles('', 'added', true)).toEqual(['Alpha', 'Track 9', 'Track 10']);
});

it('sorts keys round the wheel, whichever way they are written', () => {
  // 8A, 8B, 9A.
  expect(tracks.map((t) => t.key && wheelPlace(t.key))).toEqual([16, 17, 18]);
  expect(titles('', 'key')).toEqual(['Track 10', 'Track 9', 'Alpha']);
});
