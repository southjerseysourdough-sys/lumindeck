/**
 * Filter knob travel: -1 is the low pass closed, 0 is off, 1 is the high pass fully up. The
 * cutoffs match `crates/dsp/src/filter.rs` and are only used to label the knob.
 */
const LOW_PASS_HZ = [20_000, 60] as const;
const HIGH_PASS_HZ = [20, 10_000] as const;
/** Centre to end stop takes a little over a second. */
const SWEEP_PER_SECOND = 0.85;

export function filterCutoffHz(position: number): number | null {
  if (position === 0) return null;
  const [start, end] = position < 0 ? LOW_PASS_HZ : HIGH_PASS_HZ;
  return start * (end / start) ** Math.min(1, Math.abs(position));
}

export function formatFilter(position: number): string {
  const hz = filterCutoffHz(position);
  if (hz === null) return 'Off';
  const cutoff = hz >= 1000 ? `${(hz / 1000).toFixed(1)} kHz` : `${hz.toFixed(0)} Hz`;
  return `${position < 0 ? 'LP' : 'HP'} ${cutoff}`;
}

/** Moves the knob for a held key. A sweep back toward the centre stops there, so it lands on off. */
export function sweepFilter(position: number, direction: -1 | 1, elapsedMs: number): number {
  const next = position + direction * SWEEP_PER_SECOND * (elapsedMs / 1000);
  if (position * direction < 0 && next * direction >= 0) return 0;
  return Math.min(1, Math.max(-1, next));
}
