/** LED meter ladder: the level in dBFS at which each segment lights, bottom to top. */
export const METER_STEPS = [
  -48, -42, -36, -30, -27, -24, -21, -18, -15, -12, -9, -6, -4, -2, -0.3,
] as const;

export type SegmentTone = 'ok' | 'warn' | 'clip';

export function segmentTone(step: number): SegmentTone {
  if (step >= -0.3) return 'clip';
  return step >= -6 ? 'warn' : 'ok';
}

/** How many segments a linear peak lights. */
export function litSegments(peak: number): number {
  if (!(peak > 0)) return 0;
  const db = 20 * Math.log10(peak);
  return METER_STEPS.filter((step) => db >= step).length;
}
