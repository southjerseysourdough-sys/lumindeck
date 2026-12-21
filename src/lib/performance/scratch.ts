import { SECONDS_PER_TURN } from './platter';

/**
 * Default feel: 100 mouse counts move the record 45 degrees, about 0.23 s of audio at 33⅓ rpm.
 * Tuned in the phase 4 listening tests, then exposed in settings.
 */
export const DEFAULT_DEGREES_PER_100_COUNTS = 45;

/** Seconds of audio one vertical mouse count moves. Pushing the mouse away (up) is forward. */
export function countsToSeconds(
  movementY: number,
  degreesPer100 = DEFAULT_DEGREES_PER_100_COUNTS,
): number {
  return (-movementY * (degreesPer100 / 360) * SECONDS_PER_TURN) / 100;
}

export interface ScratchTransport {
  grab: () => Promise<unknown>;
  move: (seconds: number) => Promise<unknown>;
  release: () => Promise<unknown>;
}

type Op = 'grab' | 'release' | number;

/**
 * Sends one deck's scratch gesture to the engine in order. Movement that arrives while a send is
 * in flight is summed into the next move, so a 1000 Hz mouse cannot flood IPC and no movement is
 * lost. Release always arrives after the last move.
 */
export class ScratchLink {
  private ops: Op[] = [];
  private busy = false;

  constructor(
    private readonly transport: ScratchTransport,
    private readonly onError: (error: unknown) => void = () => undefined,
  ) {}

  grab(): void {
    this.enqueue('grab');
  }

  move(seconds: number): void {
    if (seconds === 0 || !Number.isFinite(seconds)) return;
    this.enqueue(seconds);
  }

  release(): void {
    this.enqueue('release');
  }

  private enqueue(op: Op): void {
    const last = this.ops.at(-1);
    if (typeof op === 'number' && typeof last === 'number') {
      this.ops[this.ops.length - 1] = last + op;
    } else {
      this.ops.push(op);
    }
    void this.pump();
  }

  private async pump(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    for (let op = this.ops.shift(); op !== undefined; op = this.ops.shift()) {
      try {
        if (op === 'grab') await this.transport.grab();
        else if (op === 'release') await this.transport.release();
        else await this.transport.move(op);
      } catch (error) {
        this.onError(error);
      }
    }
    this.busy = false;
  }
}
