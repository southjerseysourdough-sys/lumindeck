import type { TrackKey } from '@/lib/engine/types';

/** Furthest key shift either way, in semitones. The engine clamps to the same range. */
export const MAX_KEY_SHIFT = 12;

export function formatSemitones(semitones: number): string {
  if (semitones === 0) return '0';
  return `${semitones > 0 ? '+' : '−'}${String(Math.abs(semitones))}`;
}

/** `camelot` is the numbered wheel DJs mix by (8A), `standard` the musical name (Am). */
export type KeyNotation = 'camelot' | 'standard';

const MAJOR = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const MINOR = ['Cm', 'C♯m', 'Dm', 'E♭m', 'Em', 'Fm', 'F♯m', 'Gm', 'G♯m', 'Am', 'B♭m', 'Bm'];

const wrap = (pitch: number) => ((pitch % 12) + 12) % 12;

export function transpose(key: TrackKey, semitones: number): TrackKey {
  return { ...key, tonic: wrap(key.tonic + semitones) };
}

export function formatKey({ tonic, minor }: TrackKey, notation: KeyNotation): string {
  if (notation === 'standard') return (minor ? MINOR : MAJOR)[tonic] ?? '';
  // A fifth up is one step round the wheel, and a minor key sits beside its relative major.
  const relativeMajor = minor ? wrap(tonic + 3) : tonic;
  return `${String(((relativeMajor * 7 + 7) % 12) + 1)}${minor ? 'A' : 'B'}`;
}
