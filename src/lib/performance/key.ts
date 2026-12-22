/** Furthest key shift either way, in semitones. The engine clamps to the same range. */
export const MAX_KEY_SHIFT = 12;

export function formatSemitones(semitones: number): string {
  if (semitones === 0) return '0';
  return `${semitones > 0 ? '+' : '−'}${String(Math.abs(semitones))}`;
}
