import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useEngineStore } from '@/stores/engine';
import { outputState } from '@/test/output';
import { StatsPanel } from './stats-panel';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), Channel: vi.fn() }));

afterEach(() => {
  cleanup();
  useEngineStore.setState({ appInfo: null, stats: null });
});

it('comes into view when it opens, and stays put while the numbers change', () => {
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  const stats = {
    averageLoad: 0.1,
    peakLoad: 0.2,
    overruns: 0,
    lateCallbacks: 0,
    worstGapMs: 10,
    backendXruns: 0,
    streamErrors: 0,
    callbacks: 1,
    bufferFrames: 480,
    outputLatencyMs: 10,
  };
  useEngineStore.setState({
    appInfo: {
      name: 'Lumindeck',
      version: '0.1.0',
      output: outputState,
      deckCount: 2,
      libraryError: null,
      updates: false,
    },
    stats: stats as never,
  });
  const { rerender } = render(<StatsPanel />);
  expect(screen.getByRole('region', { name: 'Engine stats' })).toBeTruthy();
  rerender(<StatsPanel />);
  expect(scroll).toHaveBeenCalledTimes(1);
});
