import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { DeckSnapshot } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';
import { startMixReference, useMixReference } from '@/stores/mix-reference';
import { usePerformanceStore } from '@/stores/performance';
import { useTracksStore } from '@/stores/tracks';
import { useFactsStore } from '@/stores/waveforms';

const decks = (...on: [playing: boolean, more?: Partial<DeckSnapshot>][]) => {
  act(() => {
    useEngineStore.setState({
      decks: on.map(
        ([playing, more]) =>
          ({ playing, previewing: false, pitch: 1, keyShift: 0, ...more }) as DeckSnapshot,
      ),
    });
  });
};
const facts = (bpm: number, tonic: number) => ({
  tempo: { bpm, beats: [], firstBar: 0 },
  key: { tonic, minor: true },
  loudness: null,
});
const loaded = { pending: false, track: { trackId: 1 } as never };
let stop: () => void;

beforeEach(() => {
  usePerformanceStore.setState({ focusDeck: 0 });
  useTracksStore.setState({ decks: { 0: loaded, 1: loaded } });
  useFactsStore.setState({ decks: { 0: facts(120, 9), 1: facts(100, 0) } });
  decks([false], [false]);
  stop = startMixReference();
});
afterEach(() => {
  stop();
  cleanup();
  useTracksStore.setState({ decks: {} });
  useFactsStore.setState({ decks: {} });
  useEngineStore.setState({ decks: [] });
});

it('stays with the deck that has been playing the longest', () => {
  const { result } = renderHook(useMixReference);
  expect(result.current?.deck).toBe(0);
  decks([false], [true]);
  expect(result.current?.deck).toBe(1);
  decks([true], [true]);
  expect(result.current?.deck).toBe(1);
  decks([true], [false]);
  expect(result.current?.deck).toBe(0);
  // Only a cue that is held.
  decks([false], [true, { previewing: true }]);
  expect(result.current?.deck).toBe(0);
});

it('goes by what the deck shows, and by the other deck if one is empty', () => {
  const { result } = renderHook(useMixReference);
  decks([true, { pitch: 1.05, keyShift: 2 }], [false]);
  expect(result.current).toEqual({ deck: 0, key: { tonic: 11, minor: true }, bpm: 126 });
  const before = result.current;
  decks([true, { pitch: 1.05001, keyShift: 2 }], [false]);
  expect(result.current).toBe(before);

  decks([false], [false]);
  act(() => {
    useTracksStore.setState({ decks: { 1: loaded } });
  });
  expect(result.current?.deck).toBe(1);
  act(() => {
    useTracksStore.setState({ decks: {} });
  });
  expect(result.current).toBeNull();
});
