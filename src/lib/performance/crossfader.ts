import type { MixerSide } from '@/lib/engine/types';

/** How the cut keys behave. See docs/performance-ui.md section 3. */
export type FaderMode = 'open' | 'closed';

/** Crossfader end that solos a channel assigned to `side`, or null for Thru (never faded). */
export function sideEnd(side: MixerSide): -1 | 1 | null {
  if (side === 'a') return -1;
  if (side === 'b') return 1;
  return null;
}

export interface CrossfaderInput {
  /** Resting position set by the mouse or Z, X and C, from -1 (A) to 1 (B). */
  rest: number;
  mode: FaderMode;
  /** True while any cut key is held. */
  cut: boolean;
  /** Crossfader assignment of the focused deck. */
  focusSide: MixerSide;
}

/**
 * Position to send to the engine.
 *
 * Rest open: the fader sits at its resting position; holding a cut key throws it to the far end,
 * silencing the focused deck. Rest closed: the fader sits at the far end (focused deck silent);
 * holding a cut key opens the focused deck. A Thru channel ignores the crossfader, so cuts do
 * nothing to it and the resting position is used.
 */
export function effectiveCrossfader({ rest, mode, cut, focusSide }: CrossfaderInput): number {
  const end = sideEnd(focusSide);
  if (end === null) return rest;
  if (mode === 'open') return cut ? -end : rest;
  return cut ? end : -end;
}

/** Moves `rest` toward an end at `unitsPerSecond` for `elapsedMs`, clamped to the fader. */
export function glide(rest: number, direction: -1 | 1, elapsedMs: number, unitsPerSecond = 2) {
  return Math.min(1, Math.max(-1, rest + direction * unitsPerSecond * (elapsedMs / 1000)));
}
