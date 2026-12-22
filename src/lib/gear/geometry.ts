/**
 * Turntable layout in design units, seen from directly above. The drawing and the DOM controls
 * both scale from these, so they stay aligned at every size.
 */
export const DECK = { width: 460, height: 366 };

export const PLATTER = {
  x: 178,
  y: 180,
  /** Outer edge of the metal platter. */
  rim: 164,
  /** Edge of the vinyl. */
  record: 148,
  label: 49,
  spindle: 3.6,
};

/** Where the music starts and ends on the record, as radii. */
export const GROOVE = { outer: 143, inner: 60 };

export const ARM = {
  x: 398,
  y: 82,
  /** Pivot to stylus. */
  length: 240,
  /** Angle while parked on its rest. */
  parked: (101 * Math.PI) / 180,
} as const;

/** Tonearm angle that puts the stylus at `radius` from the spindle (canvas angles, y down). */
export function armAngleAt(radius: number): number {
  const dx = PLATTER.x - ARM.x;
  const dy = PLATTER.y - ARM.y;
  const d = Math.hypot(dx, dy);
  const cos = (d * d + ARM.length * ARM.length - radius * radius) / (2 * d * ARM.length);
  return Math.atan2(dy, dx) - Math.acos(Math.min(1, Math.max(-1, cos)));
}

/** Tonearm angle for a play position: the arm is a readout of progress through the track. */
export function armAngle(progress: number): number {
  const p = Math.min(1, Math.max(0, progress));
  return armAngleAt(GROOVE.outer + (GROOVE.inner - GROOVE.outer) * p);
}
