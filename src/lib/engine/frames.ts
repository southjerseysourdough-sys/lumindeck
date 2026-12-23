export interface FrameCount {
  drawn: number;
  /** Refreshes of the screen that passed without a new picture. */
  dropped: number;
  worstMs: number;
}

/** Reads the refresh rate of the screen and the missed ones from the times of drawn frames. */
export function countFrames(times: readonly number[]): FrameCount {
  const steps = times.slice(1).map((time, i) => time - (times[i] ?? time));
  const refresh = steps.toSorted((a, b) => a - b)[Math.floor(steps.length / 2)] ?? 0;
  if (refresh <= 0) return { drawn: times.length, dropped: 0, worstMs: 0 };
  return {
    drawn: times.length,
    dropped: steps.reduce((sum, step) => sum + Math.max(0, Math.round(step / refresh) - 1), 0),
    worstMs: Math.max(...steps),
  };
}
