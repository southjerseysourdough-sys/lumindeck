/** Share of the hand's movement that a playing deck gains or loses. */
export const NUDGE_SHARE = 0.03;
/** Most a nudge changes the speed. The engine has the same limit. */
export const NUDGE_LIMIT = 0.1;
/** Share of the hand's movement that a stopped deck is moved by. */
export const SEARCH_SHARE = 0.1;
/** Smooths the coarse steps of a mouse, in milliseconds. */
const SMOOTH_MS = 50;

/** Turns hand movement into a change of motor speed that follows how fast the hand moves. */
export class NudgeMeter {
  private moved = 0;
  /** Seconds of record per second. */
  private speed = 0;

  constructor(private last: number) {}

  move(seconds: number): void {
    this.moved += seconds;
  }

  /** Speed change now, 0 when the hand rests. Call it once per frame. */
  read(nowMs: number): number {
    const elapsed = nowMs - this.last;
    if (elapsed > 0) {
      const target = this.moved / (elapsed / 1000);
      this.speed += (target - this.speed) * (1 - Math.exp(-elapsed / SMOOTH_MS));
      this.moved = 0;
      this.last = nowMs;
    }
    const bend = Math.min(NUDGE_LIMIT, Math.max(-NUDGE_LIMIT, this.speed * NUDGE_SHARE));
    // Steps finer than this cannot be heard, and each one is a message to the engine.
    return Math.round(bend * 1000) / 1000 || 0;
  }
}
