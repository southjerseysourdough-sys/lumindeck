import type { TrackKey } from '@/lib/engine/types';
import { formatKey } from '@/lib/performance/key';
import { PITCH_RANGES } from '@/lib/performance/pitch';

/** Number on the wheel, 1 to 12. */
export function wheelNumber(key: TrackKey): number {
  return parseInt(formatKey(key, 'camelot'));
}

/** `next` is one step round the wheel, `relative` the minor or major key with the same notes. */
export type KeyFit = 'same' | 'next' | 'relative';

/** Why two keys sound good together, or `null` if they are further apart than that. */
export function keyFit(a: TrackKey, b: TrackKey): KeyFit | null {
  const steps = (wheelNumber(a) - wheelNumber(b) + 12) % 12;
  if (a.minor !== b.minor) return steps === 0 ? 'relative' : null;
  if (steps === 0) return 'same';
  return steps === 1 || steps === 11 ? 'next' : null;
}

/** Furthest speed change in percent that counts as a fit: the narrowest range of the pitch fader. */
export const TEMPO_REACH = PITCH_RANGES[0];

/** Whether a track can be brought to `target` BPM, or as sync does, to half or double that. */
export function tempoFits(bpm: number, target: number): boolean {
  return [1, 0.5, 2].some((fold) => Math.abs((fold * target) / bpm - 1) * 100 <= TEMPO_REACH);
}

/** What the next track has to go with: a deck as it sounds now. */
export interface MixReference {
  deck: number;
  /** `null` while it is not known. */
  key: TrackKey | null;
  bpm: number | null;
}
