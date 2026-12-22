import type { DeckSnapshot } from './types';

/**
 * Maps the engine clock (ns since engine start) onto `performance.now()`.
 *
 * Each event carries the engine time it was sent at. `receivedAtMs - sentAtNs / 1e6` is the clock
 * offset plus transport delay; the smallest value over a recent window is the best estimate of
 * the pure offset, because delay is never negative.
 */
export class ClockSync {
  private samples: number[] = [];
  private offsetMs: number | null = null;

  constructor(private readonly window = 120) {}

  observe(sentAtNs: number, receivedAtMs: number): void {
    this.samples.push(receivedAtMs - sentAtNs / 1e6);
    if (this.samples.length > this.window) this.samples.shift();
    this.offsetMs = Math.min(...this.samples);
  }

  get ready(): boolean {
    return this.offsetMs !== null;
  }

  /** Engine time in ns corresponding to a `performance.now()` reading. */
  engineNs(uiNowMs: number): number {
    return (uiNowMs - (this.offsetMs ?? uiNowMs)) * 1e6;
  }

  reset(): void {
    this.samples = [];
    this.offsetMs = null;
  }
}

/**
 * Playhead in frames as heard at `engineNowNs`, extrapolated from the last snapshot using its
 * rate. Clamped to the track.
 */
export function predictPosition(snapshot: DeckSnapshot, engineNowNs: number): number {
  const dtSeconds = (engineNowNs - snapshot.engineTimeNs) / 1e9;
  let position = snapshot.position + dtSeconds * snapshot.rate * snapshot.sampleRate;
  const { looping, lapped, reverse, loopStart, loopEnd } = snapshot;
  const length = loopEnd - loopStart;
  if (looping && length > 0) {
    // The engine is ahead of what is heard, so the end of the last round may still be playing.
    // A reversed deck is about to come round the other way.
    const comesRound = lapped || reverse;
    if (comesRound && position < loopStart && snapshot.position >= loopStart) position += length;
    if (position >= loopEnd) position = loopStart + ((position - loopStart) % length);
  }
  const end = snapshot.framesTotal > 0 ? snapshot.framesTotal : Number.POSITIVE_INFINITY;
  return Math.min(Math.max(position, 0), end);
}
