import type { EngineStats } from './types';

/** True when some wait between callbacks outlasted the audio queued in the device. */
export function gapExceededQueue(stats: EngineStats): boolean {
  return stats.outputLatencyMs > 0 && stats.worstGapMs > stats.outputLatencyMs;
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
    !gapExceededQueue(stats)
  );
}
