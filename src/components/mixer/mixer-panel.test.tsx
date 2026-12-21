import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useEngineStore } from '@/stores/engine';
import { startCrossfaderSync, usePerformanceStore } from '@/stores/performance';
import { MixerPanel } from './mixer-panel';

vi.mock('@/lib/engine/client', () => ({
  engine: { setMixer: vi.fn(() => Promise.resolve(null)) },
  errorMessage: String,
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  useEngineStore.setState({ mixer: null });
  usePerformanceStore.setState(usePerformanceStore.getInitialState());
});

it('moves the crossfader by hand, follows held cuts, and shows the fader mode', () => {
  const send = vi.fn(() => Promise.resolve(null));
  const stop = startCrossfaderSync(send);
  useEngineStore.setState({
    mixer: {
      crossfader: 0,
      curve: 'blend',
      masterDb: 0,
      masterPeak: 0,
      channels: (['a', 'b'] as const).map((side) => ({ side, trimDb: 0, fader: 1, peak: 0 })),
    },
  });

  render(<MixerPanel />);
  const slider = screen.getByRole('slider', { name: 'Crossfader' });
  fireEvent.keyDown(slider, { key: 'Home' });
  fireEvent.keyDown(slider, { key: 'End' });
  expect(slider.getAttribute('aria-valuetext')).toBe('B 100%');
  expect(send.mock.calls).toEqual([[-1], [1]]);

  fireEvent.keyDown(slider, { key: 'Home' });
  act(() => {
    usePerformanceStore.getState().pressCut('KeyD');
  });
  expect(screen.getByRole('slider', { name: 'Crossfader' }).getAttribute('aria-valuetext')).toBe(
    'B 100%',
  );
  act(() => {
    usePerformanceStore.getState().releaseCut('KeyD');
  });

  fireEvent.click(screen.getByRole('radio', { name: 'Rest closed' }));
  expect(usePerformanceStore.getState().faderMode).toBe('closed');
  stop();
});
