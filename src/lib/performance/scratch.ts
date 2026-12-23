import { SECONDS_PER_TURN } from './platter';

/** Which way the mouse moves the record. `grip`: the way it is pulled where the hand has it. */
export type StrokeAxis = 'grip' | 'vertical' | 'horizontal';

/** Where the hand took the record: from its middle, right and down, with its edge at 1. */
export interface Grip {
  x: number;
  y: number;
}

export interface StrokeFeel {
  axis: StrokeAxis;
  /** Degrees the record turns for 100 mouse counts. */
  degrees: number;
}

/** 45 degrees are about 0.23 s of audio at 33⅓ rpm. */
export const DEFAULT_FEEL: StrokeFeel = { axis: 'grip', degrees: 45 };

/** Closer to the middle than this, a hand has no side of the record to pull on. */
const LABEL = 0.2;

/** Mouse counts that turn the record clockwise, which is forward. */
function forwardCounts(counts: { x: number; y: number }, axis: StrokeAxis, grip?: Grip): number {
  if (axis === 'horizontal') return counts.x;
  const reach = grip ? Math.hypot(grip.x, grip.y) : 0;
  if (axis === 'vertical' || !grip || reach < LABEL) return -counts.y;
  return (counts.y * grip.x - counts.x * grip.y) / reach;
}

/**
 * Seconds of audio a mouse movement moves. With the `grip` axis the record turns the way it is
 * pulled; with the others away from you or to the right is forward, wherever it is held.
 */
export function strokeSeconds(
  counts: { x: number; y: number },
  feel: StrokeFeel,
  grip?: Grip,
): number {
  const forward = forwardCounts(counts, feel.axis, grip);
  return (forward / 100) * (feel.degrees / 360) * SECONDS_PER_TURN;
}

/** How the keys scratch. */
export interface KeyStroke {
  /** Seconds of music under one stroke. */
  strokeLength: number;
  /** Fastest the record gets within a stroke. 1 is as fast as it plays. */
  strokeSpeed: number;
}

/** A stroke swells and fades, so its top speed is one and a half times its average. */
export function strokeTime({ strokeLength, strokeSpeed }: KeyStroke): number {
  return (1.5 * strokeLength) / strokeSpeed;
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
