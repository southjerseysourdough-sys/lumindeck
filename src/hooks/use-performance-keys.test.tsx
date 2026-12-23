import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import type { AppInfo, DeckSnapshot } from '@/lib/engine/types';
import { useCuesStore } from '@/stores/cues';
import { press } from '@/lib/performance/perform';
import { useEngineStore } from '@/stores/engine';
import { useKeysStore } from '@/stores/keys';
import { useSettingsStore } from '@/stores/settings';
import { startBendSync, usePerformanceStore } from '@/stores/performance';
import { deckPitch, usePitchStore } from '@/stores/pitch';
import { useFactsStore } from '@/stores/waveforms';
import { faderLevel, filterPosition, useToneStore } from '@/stores/tone';
import { mixerSnapshot } from '@/test/mixer';
import { usePerformanceKeys } from './use-performance-keys';

vi.mock('@/lib/engine/client', () => ({
  engine: {
    play: vi.fn(() => Promise.resolve(null)),
    pause: vi.fn(() => Promise.resolve(null)),
    cue: vi.fn(() => Promise.resolve(null)),
    cueEnd: vi.fn(() => Promise.resolve(null)),
    hotCue: vi.fn(() => Promise.resolve(null)),
    saveHotCue: vi.fn(() => Promise.resolve(null)),
    bend: vi.fn(() => Promise.resolve(null)),
    setLoop: vi.fn(() => Promise.resolve(null)),
    endRoll: vi.fn(() => Promise.resolve(null)),
    beatJump: vi.fn(() => Promise.resolve(null)),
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
  cue: 0,
  previewing: false,
  loopStart: 0,
  loopEnd: 0,
  looping: false,
  lapped: false,
  reverse: false,
  sync: false,
  following: false,
  leading: false,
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

  it('lets go of the keys when another window comes up, but not of a controller', () => {
    const { unmount } = renderHook(() => {
      usePerformanceKeys();
    });
    key('keydown', 'KeyD');
    key('keydown', 'BracketRight');
    act(() => {
      press({ type: 'cut' }, 'midi:Pad:note:1:36');
      press({ type: 'bend', direction: 1, otherDeck: false }, 'midi:Pad:note:1:37');
      window.dispatchEvent(new Event('blur'));
    });
    const held = () => {
      const { heldCuts, heldBends } = usePerformanceStore.getState();
      return [...heldCuts, ...heldBends.map(({ code }) => code)];
    };
    expect(held()).toEqual(['midi:Pad:note:1:36', 'midi:Pad:note:1:37']);
    key('keydown', 'Escape');
    expect(held()).toEqual([]);
    unmount();
  });

  it('follows changed keys', () => {
    useEngineStore.setState({ mixer: mixerSnapshot() });
    const { unmount } = renderHook(() => {
      usePerformanceKeys();
    });
    vi.mocked(engine.setMixer).mockClear();
    useKeysStore.getState().bind('fx1', 'F9', 'Comma');
    key('keydown', 'Comma');
    expect(engine.setMixer).not.toHaveBeenCalled();
    key('keydown', 'F9');
    expect(engine.setMixer).toHaveBeenCalledTimes(1);
    key('keydown', 'KeyD');
    key('keydown', 'Slash');
    expect(useSettingsStore.getState().open).toBe(true);
    expect(usePerformanceStore.getState().heldCuts).toEqual([]);
    useSettingsStore.getState().close();
    useKeysStore.getState().reset();
    unmount();
  });

  it('turns the effect units on and off', () => {
    const mixer = mixerSnapshot();
    useEngineStore.setState({
      mixer: { ...mixer, fx: mixer.fx.map((fx, unit) => ({ ...fx, on: unit === 1 })) },
    });
    const { unmount } = renderHook(() => {
      usePerformanceKeys();
    });
    vi.mocked(engine.setMixer).mockClear();
    key('keydown', 'Comma');
    key('keydown', 'Comma', { repeat: true });
    key('keydown', 'Period');
    expect(vi.mocked(engine.setMixer).mock.calls).toEqual([
      [{ type: 'fxOn', unit: 0, on: true }],
      [{ type: 'fxOn', unit: 1, on: false }],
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
    key('keydown', 'PageDown');
    key('keyup', 'PageDown');
    expect([deckPitch(0).percent, deckPitch(1).percent]).toEqual([0.02, -0.02]);
    expect(faderLevel(0)).toBeCloseTo(0.98);
    unmount();
  });

  it('moves the channel fader with its keys, unless Tab put a slider in focus', async () => {
    const { unmount } = renderHook(() => {
      usePerformanceKeys();
    });
    key('keydown', 'PageDown');
    await vi.waitFor(() => {
      expect(faderLevel(0)).toBeLessThan(0.95);
    });
    key('keyup', 'PageDown');
    expect(usePerformanceStore.getState().heldFaders).toEqual([]);

    const main = document.createElement('main');
    main.innerHTML = '<span role="slider" tabindex="0"></span>';
    document.body.append(main);
    const slider = main.querySelector('span');
    slider?.focus();
    slider?.dispatchEvent(new KeyboardEvent('keydown', { code: 'PageDown', bubbles: true }));
    expect(usePerformanceStore.getState().heldFaders).toEqual([]);
    // After a mouse drag the keyboard goes back to the live keys.
    window.dispatchEvent(new Event('pointerup'));
    expect(document.activeElement).toBe(document.body);
    main.remove();
    unmount();
  });

  it('scratches the deck the key was pressed for, whatever comes up first', () => {
    const { unmount } = renderHook(() => {
      usePerformanceKeys();
    });
    const held = () => usePerformanceStore.getState().heldScratches;
    key('keydown', 'ArrowRight');
    key('keydown', 'ArrowLeft', { shiftKey: true });
    expect(held()).toEqual([
      { code: 'ArrowRight', direction: 1, deck: 0 },
      { code: 'ArrowLeft', direction: -1, deck: 1 },
    ]);
    // The keys do not go along to the other deck.
    expect(usePerformanceStore.getState().focusDeck).toBe(0);
    key('keyup', 'ArrowLeft');
    expect(held()).toHaveLength(1);
    window.dispatchEvent(new Event('blur'));
    expect(held()).toEqual([]);
    useEngineStore.setState({ decks: [deck(0, false), deck(2, true)] });
    key('keydown', 'ArrowRight');
    expect(held()).toEqual([]);
    unmount();
  });

  it('goes on scratching while the mouse holds a fader', () => {
    const { unmount } = renderHook(() => {
      usePerformanceKeys();
    });
    const main = document.createElement('main');
    main.innerHTML = '<span role="slider" tabindex="0"></span>';
    document.body.append(main);
    const slider = main.querySelector('span');
    const heard = vi.fn();
    slider?.addEventListener('keydown', heard);
    slider?.focus();
    const arrow = () =>
      slider?.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', bubbles: true }));
    arrow();
    expect(heard).toHaveBeenCalledTimes(1);
    expect(usePerformanceStore.getState().heldScratches).toEqual([]);

    slider?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    arrow();
    expect(heard).toHaveBeenCalledTimes(1);
    expect(usePerformanceStore.getState().heldScratches).toHaveLength(1);
    window.dispatchEvent(new Event('pointerup'));
    expect(usePerformanceStore.getState().heldScratches).toHaveLength(1);
    key('keyup', 'ArrowRight');
    expect(usePerformanceStore.getState().heldScratches).toEqual([]);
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

  it('holds cues, jumps to hot cues and keeps a previewed deck going with play', () => {
    const at = (seconds: number) => ({ seconds, end: null });
    const cues = [at(1.5), null, null, null, null, null, null, at(9)];
    useCuesStore.setState({ decks: { 0: { trackId: 1, cues }, 1: { trackId: 2, cues } } });
    const { unmount } = renderHook(() => {
      usePerformanceKeys();
    });
    key('keydown', 'KeyA');
    expect(engine.cue).toHaveBeenCalledWith(0, true);
    key('keydown', 'Digit8', { shiftKey: true });
    expect(engine.hotCue).toHaveBeenCalledWith(1, at(9), true);
    // Shift can come up first; the key still belongs to the deck it was pressed for.
    key('keyup', 'Digit8');
    expect(engine.cueEnd).toHaveBeenLastCalledWith(1);

    useEngineStore.setState({ decks: [{ ...deck(1, true), previewing: true }, deck(2, true)] });
    key('keydown', 'Space');
    expect(engine.play).toHaveBeenCalledWith(0);
    expect(engine.pause).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('blur'));
    expect(engine.cueEnd).toHaveBeenLastCalledWith(0);

    key('keydown', 'Digit1', { ctrlKey: true });
    expect(engine.hotCue).toHaveBeenCalledTimes(1);
    expect(useCuesStore.getState().decks[0]?.cues[0]).toBeNull();
    // Other Ctrl combinations are not ours.
    expect(key('keydown', 'KeyA', { ctrlKey: true }).defaultPrevented).toBe(false);
    unmount();
  });

  it('loops, rolls while held and jumps on the focused or the other deck', () => {
    const beats = Array.from({ length: 100 }, (_, n) => n / 2);
    const facts = { tempo: { bpm: 120, beats, firstBar: 0 }, key: null, loudness: null };
    useFactsStore.setState({ decks: { 0: facts, 1: facts } });
    const { unmount } = renderHook(() => {
      usePerformanceKeys();
    });
    key('keydown', 'KeyQ');
    expect(vi.mocked(engine.setLoop).mock.lastCall?.[0]).toBe(0);
    expect(vi.mocked(engine.setLoop).mock.lastCall?.[3]).toBe(false);
    key('keydown', 'KeyT', { shiftKey: true });
    expect(vi.mocked(engine.setLoop).mock.lastCall?.[0]).toBe(1);
    expect(vi.mocked(engine.setLoop).mock.lastCall?.[3]).toBe(true);
    key('keydown', 'Quote');
    expect(engine.beatJump).toHaveBeenCalledTimes(1);
    expect(engine.endRoll).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('blur'));
    expect(engine.endRoll).toHaveBeenCalledWith(1);
    unmount();
    useFactsStore.setState({ decks: {} });
  });
});
