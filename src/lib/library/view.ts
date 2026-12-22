import type { LibraryTrack, Play, TrackKey } from '@/lib/engine/types';
import { wheelNumber } from './harmony';

export type SortBy =
  'title' | 'artist' | 'album' | 'genre' | 'bpm' | 'key' | 'seconds' | 'added' | 'stars';

/** The list on show: the whole library, or what was played, or a crate by its number. */
export type Source = 'all' | 'history' | number;

export interface Sort {
  by: SortBy;
  descending: boolean;
}

/** Without case and accents, so that "beyonce" finds "Beyoncé". */
export const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Mark}/gu, '')
    .toLowerCase();

/** Worked out once per track; a changed track is a new object. */
const searchable = new WeakMap<LibraryTrack, string>();

function searchText(track: LibraryTrack): string {
  let text = searchable.get(track);
  if (text === undefined) {
    text = plain([track.title, track.artist, track.album, track.genre].join('\n'));
    searchable.set(track, text);
  }
  return text;
}

/** Place on the wheel: 1A, 1B, 2A and so on. */
export function wheelPlace(key: TrackKey): number {
  return wheelNumber(key) * 2 + (key.minor ? 0 : 1);
}

export const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function value(track: LibraryTrack, by: SortBy): string | number | null {
  if (by === 'key') return track.key && wheelPlace(track.key);
  // No stars is no opinion, which is not the same as the worst one.
  if (by === 'stars') return track.stars || null;
  return track[by];
}

/**
 * The tracks that contain every word of `search`, in order. Tracks without a value come last. Without
 * a sort they stay in the order they have.
 */
export function viewTracks(
  tracks: readonly LibraryTrack[],
  search: string,
  sort: Sort | null,
): LibraryTrack[] {
  const words = plain(search).split(/\s+/).filter(Boolean);
  const found = tracks.filter((track) => words.every((word) => searchText(track).includes(word)));
  if (!sort) return found;
  const { by, descending } = sort;
  const way = descending ? -1 : 1;
  return found.sort((a, b) => {
    const [x, y] = [value(a, by), value(b, by)];
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    const order =
      typeof x === 'number' && typeof y === 'number'
        ? x - y
        : collator.compare(String(x), String(y));
    return order === 0 ? collator.compare(a.title, b.title) : order * way;
  });
}

/** The tracks with these paths, in that order. One that is not in the library is left out. */
export function inOrder(
  tracks: readonly LibraryTrack[],
  paths: readonly string[],
): readonly LibraryTrack[] {
  const byPath = new Map(tracks.map((track) => [track.path, track]));
  return paths.flatMap((path) => byPath.get(path) ?? []);
}

/**
 * What was played, as rows for the list. Each has a number of its own, as a track can be in there more
 * than once, and `added` is when it was played. A track that has left the library has only its name.
 */
export function asRows(
  tracks: readonly LibraryTrack[],
  plays: readonly Play[],
): readonly LibraryTrack[] {
  const byPath = new Map(tracks.map((track) => [track.path, track]));
  return plays.map(({ id, path, title, artist, at }) => {
    const track = byPath.get(path) ?? { ...UNKNOWN, path, title, artist };
    return { ...track, id: playRow(id), added: at };
  });
}

/** Row numbers of plays are negative, so they are never those of tracks. It works both ways. */
export const playRow = (id: number) => -id;

const UNKNOWN = {
  album: null,
  genre: null,
  seconds: null,
  bpm: null,
  key: null,
  unreadable: false,
  stars: 0,
};
