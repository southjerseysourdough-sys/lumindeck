import { describe, expect, it } from 'vitest';
import { audioHealthy } from './health';
import type { EngineStats } from './types';

const base: EngineStats = {
  callbacks: 1000,
  overruns: 0,
  lateCallbacks: 3,
  worstGapMs: 18,
  backendXruns: 0,
  peakLoad: 0.07,
  averageLoad: 0.002,
  bufferFrames: 960,
  requestedBufferFrames: 256,
  outputLatencyMs: 21,
  sampleRate: 96_000,
  channels: 8,
  streamErrors: 0,
  streamLost: false,
};

describe('audioHealthy', () => {
  it('treats late callbacks within the queued audio as jitter', () => {
    expect(audioHealthy(base)).toBe(true);
  });

  it('flags a gap longer than the queued audio', () => {
    // 21 ms queued plus the 10 ms buffer just written.
    expect(audioHealthy({ ...base, worstGapMs: 30 })).toBe(true);
    expect(audioHealthy({ ...base, worstGapMs: 40 })).toBe(false);
  });

  it('flags overruns, driver xruns and stream errors', () => {
    expect(audioHealthy({ ...base, overruns: 1 })).toBe(false);
    expect(audioHealthy({ ...base, backendXruns: 1 })).toBe(false);
    expect(audioHealthy({ ...base, streamErrors: 1 })).toBe(false);
    expect(audioHealthy({ ...base, streamLost: true })).toBe(false);
  });

  it('cannot judge a gap without a reported latency', () => {
    expect(audioHealthy({ ...base, worstGapMs: 40, outputLatencyMs: 0 })).toBe(true);
  });
});
