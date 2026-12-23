import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MixerSnapshot } from '@/lib/engine/types';
import { useEngineStore } from './engine';
import { startCrossfaderSync, usePerformanceStore } from './performance';
import { mixerChannel } from '@/test/mixer';

vi.mock('@/lib/engine/client', () => ({ engine: {}, errorMessage: String }));

const mixer = (crossfader: number): MixerSnapshot => ({
  crossfader,
  curve: 'cut',
  masterDb: 0,
  masterPeak: 0,
  limiterDb: 0,
  phones: { output: 'off', mix: 0, levelDb: -12 },
  fx: [],
  channels: [mixerChannel('a'), mixerChannel('b')],
});

afterEach(() => {
  usePerformanceStore.setState(usePerformanceStore.getInitialState());
  useEngineStore.setState({ mixer: null });
});

describe('crossfader sync', () => {
  it('adopts the engine position first, then sends every change in order', () => {
    const send = vi.fn(() => Promise.resolve(null));
    const stop = startCrossfaderSync(send);
    useEngineStore.setState({ mixer: mixer(-0.25) });
    expect(usePerformanceStore.getState().rest).toBe(-0.25);
    expect(send).not.toHaveBeenCalled();

    const perf = usePerformanceStore.getState();
    // A quick tap: press and release before any IPC completes. Both edges must be sent.
    perf.pressCut('KeyD');
    perf.releaseCut('KeyD');
    expect(send.mock.calls).toEqual([[1], [-0.25]]);

    perf.toggleFaderMode();
    perf.pressCut('KeyF');
    perf.pressCut('KeyD');
    perf.releaseCut('KeyF');
    perf.releaseCut('KeyD');
    expect(send.mock.calls.slice(2)).toEqual([[1], [-1], [1]]);
    stop();
  });

  it('switches to rest open when the fader is moved by hand', () => {
    const perf = usePerformanceStore.getState();
    perf.toggleFaderMode();
    expect(usePerformanceStore.getState().faderMode).toBe('closed');
    perf.moveRest(2);
    expect(usePerformanceStore.getState()).toMatchObject({ rest: 1, faderMode: 'open' });
  });

  it('follows the focused deck for cuts', () => {
    const send = vi.fn(() => Promise.resolve(null));
    const stop = startCrossfaderSync(send);
    useEngineStore.setState({ mixer: mixer(0) });
    usePerformanceStore.getState().setFocus(1);
    usePerformanceStore.getState().pressCut('KeyD');
    expect(send).toHaveBeenLastCalledWith(-1);
    stop();
  });
});
