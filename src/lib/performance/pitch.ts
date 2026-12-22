/** Pitch fader and platter speed maths. The engine takes one motor speed ratio (1 = 33⅓ rpm). */

export const PITCH_RANGES = [8, 16, 50] as const;
export type PitchRange = (typeof PITCH_RANGES)[number];

export type PlatterSpeed = 33 | 45;

/** Motor speed for each switch position, relative to 33⅓ rpm. */
export const SPEED_RATIO: Record<PlatterSpeed, number> = { 33: 1, 45: 45 / (100 / 3) };

/** Smallest fader move in percent: fine enough to hold a beat match, coarser on wide ranges. */
export const PITCH_STEP: Record<PitchRange, number> = { 8: 0.02, 16: 0.05, 50: 0.1 };

const round2 = (value: number) => Math.round(value * 100) / 100;

export function toRatio(speed: PlatterSpeed, percent: number): number {
  return SPEED_RATIO[speed] * (1 + percent / 100);
}

/** Fader percent for a motor ratio at the given speed. */
export function toPercent(speed: PlatterSpeed, ratio: number): number {
  return round2((ratio / SPEED_RATIO[speed] - 1) * 100) + 0;
}

export function clampPercent(percent: number, range: PitchRange): number {
  return Math.min(range, Math.max(-range, percent));
}

/**
 * Reads the switch and range positions back from a motor ratio, for a UI that starts while the
 * engine is already running. Several positions can give one ratio; the smallest range wins.
 */
export function readRatio(ratio: number): { speed: PlatterSpeed; range: PitchRange } {
  for (const range of PITCH_RANGES) {
    for (const speed of [33, 45] as const) {
      if (Math.abs(toPercent(speed, ratio)) <= range) return { speed, range };
    }
  }
  return { speed: 33, range: 50 };
}

export function formatPercent(percent: number): string {
  if (percent === 0) return '0.00';
  return `${percent > 0 ? '+' : '−'}${Math.abs(percent).toFixed(2)}`;
}

/** Motor speed while a nudge is held, relative to the set pitch: about 4 ms of shift per tenth. */
export const BEND = 0.04;

/** A held pitch key steps once, waits, then runs. */
const HOLD_DELAY_MS = 350;
/** Share of the range covered per second once it runs. */
const HOLD_SPEED = 0.15;

/** Fader percent for a pitch key that went down at `origin` and has been held for `heldMs`. */
export function heldPitch(
  origin: number,
  direction: -1 | 1,
  heldMs: number,
  range: PitchRange,
): number {
  const step = PITCH_STEP[range];
  const run = (Math.max(0, heldMs - HOLD_DELAY_MS) / 1000) * range * HOLD_SPEED;
  const steps = 1 + Math.floor(run / step);
  return round2(clampPercent(origin + direction * steps * step, range));
}
