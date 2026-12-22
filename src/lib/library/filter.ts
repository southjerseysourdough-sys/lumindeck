import type { LibraryTrack, TrackKey } from '@/lib/engine/types';
import { keyFit, tempoFits, type MixReference } from './harmony';
import { collator, plain, wheelPlace } from './view';

/** What a track has to be to stay in the list. `null` and `false` ask for nothing. */
export interface Filters {
  /** Goes with the key of the deck that plays. */
  fitsKey: boolean;
  /** Can be brought to the tempo of the deck that plays. */
  fitsTempo: boolean;
  bpmFrom: number | null;
  bpmTo: number | null;
  key: TrackKey | null;
  artist: string | null;
  genre: string | null;
  /** Added in the last so many days, today being the first. */
  days: number | null;
  /** At least so many. */
  stars: number | null;
}

export const NO_FILTERS: Filters = {
  fitsKey: false,
  fitsTempo: false,
  bpmFrom: null,
  bpmTo: null,
  key: null,
  artist: null,
  genre: null,
  days: null,
  stars: null,
};

/** How many of the filters in the filter row are on. The BPM range is one. */
export function countFilters({ bpmFrom, bpmTo, key, artist, genre, days, stars }: Filters): number {
  return [bpmFrom ?? bpmTo, key, artist, genre, days, stars].filter((value) => value !== null)
    .length;
}

/** Midnight at the start of the first of those days, in seconds since 1970. */
function startOf(days: number): number {
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() - (days - 1));
  return day.getTime() / 1000;
}

/**
 * The tracks that pass every filter. One without a tempo or key does not pass a filter for it. As
 * long as the tempo or key of the deck is not known, the filter for it lets everything through.
 */
export function filterTracks(
  tracks: readonly LibraryTrack[],
  filters: Filters,
  reference: MixReference | null,
): readonly LibraryTrack[] {
  const { bpmFrom, bpmTo, days, stars } = filters;
  const tests: ((track: LibraryTrack) => boolean)[] = [];

  const deckKey = filters.fitsKey ? reference?.key : null;
  if (deckKey) tests.push(({ key }) => key !== null && keyFit(key, deckKey) !== null);
  const deckBpm = filters.fitsTempo ? reference?.bpm : null;
  if (deckBpm) tests.push(({ bpm }) => bpm !== null && tempoFits(bpm, deckBpm));

  if (bpmFrom !== null || bpmTo !== null) {
    tests.push(({ bpm }) => {
      if (bpm === null) return false;
      // As the list shows it: 123.96 reads 124.0, so it has to pass "from 124".
      const shown = Math.round(bpm * 10) / 10;
      return shown >= (bpmFrom ?? 0) && shown <= (bpmTo ?? Infinity);
    });
  }
  if (filters.key) {
    const place = wheelPlace(filters.key);
    tests.push(({ key }) => key !== null && wheelPlace(key) === place);
  }
  for (const by of ['artist', 'genre'] as const) {
    const wanted = filters[by];
    if (wanted === null) continue;
    const name = plain(wanted);
    tests.push((track) => track[by] !== null && plain(track[by]) === name);
  }
  if (days !== null) {
    const from = startOf(days);
    tests.push(({ added }) => added >= from);
  }
  if (stars !== null) tests.push((track) => track.stars >= stars);
  return tests.length === 0 ? tracks : tracks.filter((track) => tests.every((test) => test(track)));
}

export interface NameCount {
  name: string;
  count: number;
}

/** Every artist or genre in the library, in order. Spellings that differ only in case are one. */
export function namesOf(tracks: readonly LibraryTrack[], by: 'artist' | 'genre'): NameCount[] {
  const exact = new Map<string, number>();
  for (const track of tracks) {
    const name = track[by];
    if (name) exact.set(name, (exact.get(name) ?? 0) + 1);
  }
  const names = new Map<string, NameCount>();
  for (const [name, count] of exact) {
    const known = names.get(plain(name));
    if (known) known.count += count;
    else names.set(plain(name), { name, count });
  }
  return [...names.values()].sort((a, b) => collator.compare(a.name, b.name));
}

/** All 24 keys, round the wheel. */
export const WHEEL: readonly TrackKey[] = Array.from({ length: 24 }, (_, i) => ({
  tonic: i % 12,
  minor: i < 12,
})).sort((a, b) => wheelPlace(a) - wheelPlace(b));
