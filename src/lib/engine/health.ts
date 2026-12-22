import type { EngineStats } from './types';

/**
 * Audio the device holds right after a callback: what was queued when it began plus the buffer it
 * added. 0 when the backend reports no latency.
 */
export function queuedMs(stats: EngineStats): number {
  if (stats.outputLatencyMs <= 0) return 0;
  return stats.outputLatencyMs + (stats.bufferFrames * 1000) / Math.max(stats.sampleRate, 1);
}

/** True when some wait between callbacks outlasted the audio queued in the device. */
export function gapExceededQueue(stats: EngineStats): boolean {
  const queued = queuedMs(stats);
  return queued > 0 && stats.worstGapMs > queued;
}

/**
 * No sign of an audible dropout since the last reset. Late callbacks alone are scheduling jitter.
 * Mirrors `EngineStats::healthy` in `crates/engine/src/state.rs`.
 */
export function audioHealthy(stats: EngineStats): boolean {
  return (
    stats.overruns === 0 &&
    stats.backendXruns === 0 &&
    stats.streamErrors === 0 &&
    !stats.streamLost &&
    !gapExceededQueue(stats)
  );
}
