import { SECONDS_PER_TURN } from './platter';

/** Which way the mouse moves the record. */
export type StrokeAxis = 'vertical' | 'horizontal';

export interface StrokeFeel {
  axis: StrokeAxis;
  /** Degrees the record turns for 100 mouse counts. */
  degrees: number;
}

/** 45 degrees are about 0.23 s of audio at 33⅓ rpm. */
export const DEFAULT_FEEL: StrokeFeel = { axis: 'vertical', degrees: 45 };

/** Seconds of audio a mouse movement moves. Away from you or to the right is forward. */
export function strokeSeconds(counts: { x: number; y: number }, feel: StrokeFeel): number {
  const forward = feel.axis === 'vertical' ? -counts.y : counts.x;
  return (forward / 100) * (feel.degrees / 360) * SECONDS_PER_TURN;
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
