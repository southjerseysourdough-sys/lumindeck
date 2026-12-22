import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import type { AppInfo, DeckSnapshot } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';
import { startBendSync, usePerformanceStore } from '@/stores/performance';
import { deckPitch, usePitchStore } from '@/stores/pitch';
import { faderLevel, filterPosition, useToneStore } from '@/stores/tone';
import { mixerSnapshot } from '@/test/mixer';
import { usePerformanceKeys } from './use-performance-keys';

vi.mock('@/lib/engine/client', () => ({
  engine: {
    play: vi.fn(() => Promise.resolve(null)),
    pause: vi.fn(() => Promise.resolve(null)),
    bend: vi.fn(() => Promise.resolve(null)),
    setPitch: vi.fn(() => Promise.resolve(null)),
    setMixer: vi.fn(() => Promise.resolve(null)),
  },
  errorMessage: String,
}));

const deck = (trackId: number, playing: boolean): DeckSnapshot => ({
  trackId,
  playing,
  position: 0,
  rate: 1,
  framesReady: 1,
  framesTotal: 1,
  loading: false,
  engineTimeNs: 0,
  sampleRate: 48_000,
  pitch: 1,
  keyLock: false,
  keyShift: 0,
});

function key(type: 'keydown' | 'keyup', code: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent(type, { code, bubbles: true, cancelable: true, ...init });
  window.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  useEngineStore.setState({
    appInfo: { deckCount: 2 } as AppInfo,
    decks: [deck(1, false), deck(2, true)],
    mixer: mixerSnapshot(),
  });
});

afterEach(() => {
  usePerformanceStore.setState(usePerformanceStore.getInitialState());
  useToneStore.setState({ kills: {}, levels: {} });
  usePitchStore.setState({ decks: {} });
  useEngineStore.setState({ appInfo: null, decks: [], mixer: null });
  vi.clearAllMocks();
});

describe('usePerformanceKeys', () => {
  it('holds cuts while keys are down and ignores auto-repeat', () => {
    const { unmount } = renderHook(() => {
      usePerformanceKeys();
    });
    const down = key('keydown', 'KeyD');
    expect(down.defaultPrevented).toBe(true);
    key('keydown', 'KeyD', { repeat: true });
    key('keydown', 'KeyF');
    expect(usePerformanceStore.getState().heldCuts).toEqual(['KeyD', 'KeyF']);
    key('keyup', 'KeyD');
    expect(usePerformanceStore.getState().heldCuts).toEqual(['KeyF']);
    window.dispatchEvent(new Event('blur'));
    expect(usePerformanceStore.getState().heldCuts).toEqual([]);
    unmount();
  });

  it('plays the focused deck with Space and the other deck with Shift+Space', () => {
    const { unmount } = renderHook(() => {
      usePerformanceKeys();
    });
    key('keydown', 'Space');
    expect(engine.play).toHaveBeenCalledWith(0);
    key('keydown', 'Space', { shiftKey: true });
    expect(engine.pause).toHaveBeenCalledWith(1);
    key('keydown', 'Backquote');
    expect(usePerformanceStore.getState().focusDeck).toBe(1);
    unmount();
  });

  it('toggles fader mode, centres, and leaves text fields alone', () => {
    const { unmount } = renderHook(() => {
      usePerformanceKeys();
    });
    key('keydown', 'KeyG');
    expect(usePerformanceStore.getState().faderMode).toBe('closed');
    usePerformanceStore.setState({ rest: 0.7 });
    key('keydown', 'KeyC');
    expect(usePerformanceStore.getState()).toMatchObject({ rest: 0, faderMode: 'open' });

    const input = document.createElement('input');
    document.body.append(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD', bubbles: true }));
    expect(usePerformanceStore.getState().heldCuts).toEqual([]);
    input.remove();
    unmount();
  });

  it('toggles kills once per press, on the focused deck or with Shift on the other', () => {
    const { unmount } = renderHook(() => {
      usePerformanceKeys();
    });
    key('keydown', 'KeyH');
    key('keydown', 'KeyH', { repeat: true });
    key('keydown', 'KeyK', { shiftKey: true });
    expect(vi.mocked(engine.setMixer).mock.calls).toEqual([
      [{ type: 'kill', deck: 0, band: 'low', on: true }],
      [{ type: 'kill', deck: 1, band: 'high', on: true }],
    ]);
    unmount();
  });

  it('sweeps the filter while a key is held and stops on the centre coming back', async () => {
    const { unmount } = renderHook(() => {
      usePerformanceKeys();
    });
    key('keydown', 'KeyN');
    await vi.waitFor(() => {
      expect(filterPosition(0)).toBeLessThan(-0.05);
    });
    key('keyup', 'KeyN');
    expect(usePerformanceStore.getState().heldSweeps).toEqual([]);
    key('keydown', 'KeyM');
    await vi.waitFor(() => {
      expect(usePerformanceStore.getState().heldSweeps).toEqual([]);
    });
    expect(filterPosition(0)).toBe(0);
    key('keyup', 'KeyM');
    unmount();
  });

  it('nudges while a bracket is held and always ends the nudge, even when focus is lost', () => {
    const stopSync = startBendSync();
    const { unmount } = renderHook(() => {
      usePerformanceKeys();
    });
    key('keydown', 'BracketRight');
    key('keydown', 'BracketRight', { repeat: true });
    key('keydown', 'BracketLeft');
    key('keyup', 'BracketLeft');
    key('keyup', 'BracketRight');
    key('keydown', 'BracketLeft', { shiftKey: true });
    window.dispatchEvent(new Event('blur'));
    expect(vi.mocked(engine.bend).mock.calls).toEqual([
      [0, 1.04],
      [0, 0.96],
      [0, 1.04],
      [0, 1],
      [1, 0.96],
      [1, 1],
    ]);
    unmount();
    stopSync();
  });

  it('steps the pitch and the fader on a tap too short to reach the next frame', () => {
    const { unmount } = renderHook(() => {
      usePerformanceKeys();
    });
    key('keydown', 'Equal');
    key('keyup', 'Equal');
    key('keydown', 'Minus', { shiftKey: true });
    key('keyup', 'Minus');
    key('keydown', 'ArrowDown');
    key('keyup', 'ArrowDown');
    expect([deckPitch(0).percent, deckPitch(1).percent]).toEqual([0.02, -0.02]);
    expect(faderLevel(0)).toBeCloseTo(0.98);
    unmount();
  });

  it('moves the channel fader with the arrows, unless Tab put a slider in focus', async () => {
    const { unmount } = renderHook(() => {
      usePerformanceKeys();
    });
    key('keydown', 'ArrowDown');
    await vi.waitFor(() => {
      expect(faderLevel(0)).toBeLessThan(0.95);
    });
    key('keyup', 'ArrowDown');
    expect(usePerformanceStore.getState().heldFaders).toEqual([]);

    const main = document.createElement('main');
    main.innerHTML = '<span role="slider" tabindex="0"></span>';
    document.body.append(main);
    const slider = main.querySelector('span');
    slider?.focus();
    slider?.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowDown', bubbles: true }));
    expect(usePerformanceStore.getState().heldFaders).toEqual([]);
    // After a mouse drag the keyboard goes back to the live keys.
    window.dispatchEvent(new Event('pointerup'));
    expect(document.activeElement).toBe(document.body);
    main.remove();
    unmount();
  });

  it('does nothing for an empty deck', () => {
    useEngineStore.setState({ decks: [deck(0, false), deck(0, false)] });
    const { unmount } = renderHook(() => {
      usePerformanceKeys();
    });
    key('keydown', 'Space');
    expect(engine.play).not.toHaveBeenCalled();
    unmount();
  });
});
