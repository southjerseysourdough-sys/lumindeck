/** One turn of a 33⅓ rpm record, in seconds. */
export const SECONDS_PER_TURN = 60 / (100 / 3);

/** Platter angle in radians for a playhead position, clockwise from twelve o'clock. */
export function platterAngle(positionFrames: number, sampleRate: number): number {
  const turns = positionFrames / Math.max(sampleRate, 1) / SECONDS_PER_TURN;
  const fraction = turns - Math.floor(turns);
  return fraction * Math.PI * 2;
}
