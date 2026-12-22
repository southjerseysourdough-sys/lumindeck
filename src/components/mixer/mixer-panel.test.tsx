import { Profiler } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import { useEngineStore } from '@/stores/engine';
import { startCrossfaderSync, usePerformanceStore } from '@/stores/performance';
import { useToneStore } from '@/stores/tone';
import { mixerSnapshot } from '@/test/mixer';
import { MixerPanel } from './mixer-panel';

vi.mock('@/lib/engine/client', () => ({
  engine: { setMixer: vi.fn(() => Promise.resolve(null)) },
  errorMessage: String,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useToneStore.setState({ kills: {}, levels: {} });
  useEngineStore.setState({ mixer: null });
  usePerformanceStore.setState(usePerformanceStore.getInitialState());
});

it('moves the crossfader by hand, follows held cuts, and shows the fader mode', () => {
  const send = vi.fn(() => Promise.resolve(null));
  const stop = startCrossfaderSync(send);
  useEngineStore.setState({ mixer: mixerSnapshot() });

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

it('drives EQ, kills and filter per channel', () => {
  useEngineStore.setState({ mixer: mixerSnapshot() });
  render(<MixerPanel />);

  const low = screen.getByRole('slider', { name: 'Channel B low EQ' });
  fireEvent.keyDown(low, { key: 'Home' });
  expect(low.getAttribute('aria-valuetext')).toBe('Off');
  expect(engine.setMixer).toHaveBeenCalledWith({ type: 'eq', deck: 1, band: 'low', db: -26 });

  const kill = screen.getByRole('button', { name: 'Kill channel A high' });
  fireEvent.click(kill);
  expect(kill.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(kill);
  expect(kill.getAttribute('aria-pressed')).toBe('false');
  expect(engine.setMixer).toHaveBeenCalledWith({ type: 'kill', deck: 0, band: 'high', on: true });
  expect(engine.setMixer).toHaveBeenCalledWith({ type: 'kill', deck: 0, band: 'high', on: false });

  const filter = screen.getByRole('slider', { name: 'Channel A filter' });
  fireEvent.keyDown(filter, { key: 'End' });
  expect(filter.getAttribute('aria-valuetext')).toBe('HP 10.0 kHz');
  expect(engine.setMixer).toHaveBeenCalledWith({ type: 'filter', deck: 0, position: 1 });
});

it('puts a kill back when the engine refuses it', async () => {
  useEngineStore.setState({ mixer: mixerSnapshot() });
  render(<MixerPanel />);
  vi.mocked(engine.setMixer).mockRejectedValueOnce(new Error('engine stopped'));
  const kill = screen.getByRole('button', { name: 'Kill channel A low' });
  fireEvent.click(kill);
  await waitFor(() => {
    expect(kill.getAttribute('aria-pressed')).toBe('false');
  });
});

it('routes the headphones and cues channels only once they can be heard', () => {
  useEngineStore.setState({ mixer: mixerSnapshot() });
  render(<MixerPanel />);

  const cue = screen.getByRole<HTMLButtonElement>('button', {
    name: 'Channel B in the headphones',
  });
  expect(cue.disabled).toBe(true);
  // A stereo device has no third and fourth output to offer.
  expect(screen.queryByRole('radio', { name: 'Outputs 3 and 4' })).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: 'Split the stereo output' }));
  expect(engine.setMixer).toHaveBeenLastCalledWith({ type: 'phonesOutput', output: 'split' });

  act(() => {
    const mixer = mixerSnapshot();
    useEngineStore.setState({
      mixer: { ...mixer, phones: { ...mixer.phones, output: 'split' } },
    });
  });
  fireEvent.click(cue);
  expect(engine.setMixer).toHaveBeenLastCalledWith({ type: 'cue', deck: 1, on: true });

  const mix = screen.getByRole('slider', { name: 'Headphone mix, cue to master' });
  expect(mix.getAttribute('aria-valuetext')).toBe('Cue');
  fireEvent.doubleClick(mix);
  expect(mix.getAttribute('aria-valuetext')).toBe('Even');
  expect(engine.setMixer).toHaveBeenCalledWith({ type: 'phonesMix', mix: 0.5 });
});

it('stays still while the engine reports 60 times a second', () => {
  useEngineStore.setState({ mixer: mixerSnapshot() });
  usePerformanceStore.setState({ synced: true });
  const renders = vi.fn();
  render(
    <Profiler id="mixer" onRender={renders}>
      <MixerPanel />
    </Profiler>,
  );
  renders.mockClear();
  for (let i = 0; i < 10; i += 1) {
    act(() => {
      useEngineStore.setState({ mixer: mixerSnapshot() });
      usePerformanceStore.setState({ grabbedDeck: i % 2 });
    });
  }
  expect(renders).not.toHaveBeenCalled();
});
