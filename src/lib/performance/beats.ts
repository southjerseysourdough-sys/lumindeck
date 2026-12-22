/** Shortest and longest loop in beats. */
export const MIN_BEATS = 1 / 8;
export const MAX_BEATS = 32;
export const DEFAULT_LOOP_BEATS = 4;

export function formatBeats(beats: number): string {
  const parts = 1 / beats;
  if (beats < 1 && Number.isInteger(parts)) return `1/${String(parts)}`;
  return String(Math.round(beats * 100) / 100);
}

/** Half or double a loop length, within what there is. */
export function stepBeats(beats: number, direction: -1 | 1): number {
  const next = beats * 2 ** direction;
  return next < MIN_BEATS || next > MAX_BEATS ? beats : next;
}

/** Beat number at a moment, with fractions between beats. Goes on past both ends of the grid. */
export function beatAt(beats: readonly number[], seconds: number): number {
  let low = 0;
  let high = beats.length - 2;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((beats[middle] ?? 0) <= seconds) low = middle;
    else high = middle - 1;
  }
  const from = beats[low] ?? 0;
  const to = beats[low + 1] ?? from + 1;
  return low + (seconds - from) / (to - from);
}

/** The moment of a beat number; the reverse of {@link beatAt}. */
export function secondsAt(beats: readonly number[], beat: number): number {
  const n = Math.min(Math.max(Math.floor(beat), 0), beats.length - 2);
  const from = beats[n] ?? 0;
  const to = beats[n + 1] ?? from + 1;
  return from + (beat - n) * (to - from);
}

export interface Span {
  start: number;
  end: number;
}

/**
 * A loop of some beats around now. It starts on the nearest beat, or for a shorter loop on the
 * nearest multiple of its length, so a press that is a little early or late is still in time. Without
 * `snap` it starts right now. A deck in reverse runs into it from the end, so there it ends now.
 */
export function loopFrom(
  beats: readonly number[],
  seconds: number,
  length: number,
  { snap = true, reverse = false } = {},
): Span | null {
  if (beats.length < 2) return null;
  const step = Math.min(length, 1);
  const now = beatAt(beats, seconds);
  let first = snap ? Math.round(now / step) * step : now;
  if (reverse) first -= length;
  while (secondsAt(beats, first) < 0) first += step;
  return { start: secondsAt(beats, first), end: secondsAt(beats, first + length) };
}

/** The nearest beat, or the same moment without a beat grid. */
export function snapToBeat(beats: readonly number[] | undefined, seconds: number): number {
  if (!beats || beats.length < 2) return seconds;
  return Math.max(0, secondsAt(beats, Math.round(beatAt(beats, seconds))));
}
