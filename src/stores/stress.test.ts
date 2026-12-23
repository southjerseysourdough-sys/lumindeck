import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import type { DeckSnapshot, EngineStats, MixerControl } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';
import { mixerSnapshot } from '@/test/mixer';
import { runStressTest, stopStressTest, stressBlocker, useStressStore } from './stress';

vi.mock('@/lib/engine/client', () => {
  const call = () => vi.fn(() => Promise.resolve(null));
  return {
    engine: {
      setMixer: call(),
      reverse: call(),
      setKeyLock: call(),
      setKeyShift: call(),
      seek: call(),
      play: call(),
      pause: call(),
      resetStats: call(),
    },
    errorMessage: String,
  };
});

const deck = (over: Partial<DeckSnapshot> = {}) =>
  ({
    trackId: 5,
    playing: false,
    reverse: false,
    keyLock: false,
    keyShift: -2,
    position: 96_000,
    sampleRate: 48_000,
    ...over,
  }) as DeckSnapshot;
const stats = { overruns: 0, averageLoad: 0.1 } as EngineStats;

beforeEach(() => {
  vi.useFakeTimers();
  const mixer = mixerSnapshot();
  useEngineStore.setState({
    decks: [deck(), deck({ keyLock: true })],
    mixer: {
      ...mixer,
      masterDb: -7,
      fx: mixer.fx.map((fx) => ({ ...fx, decks: [...fx.decks, true, false] })),
    },
    stats,
    recording: null,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  useStressStore.setState({ left: null, result: null });
  useEngineStore.setState({ decks: [], mixer: null, stats: null });
});

const controls = () =>
  vi.mocked(engine.setMixer).mock.calls.map(([control]: [MixerControl]) => control);

function expectEverythingBack() {
  for (const n of [0, 1]) {
    expect(engine.pause).toHaveBeenCalledWith(n);
    expect(vi.mocked(engine.setKeyLock).mock.calls.findLast(([d]) => d === n)?.[1]).toBe(n === 1);
    expect(vi.mocked(engine.setKeyShift).mock.calls.findLast(([d]) => d === n)?.[1]).toBe(-2);
    expect(vi.mocked(engine.seek).mock.calls.findLast(([d]) => d === n)?.[1]).toBe(2);
  }
  const sent = controls();
  // Silent before anything else, and loud again after everything else.
  expect(sent[0]).toEqual({ type: 'master', db: -60 });
  expect(sent.at(-1)).toEqual({ type: 'master', db: -7 });
  expect(sent.every((c) => !('deck' in c) || c.deck < 2)).toBe(true);
  mixerSnapshot().fx.forEach((fx, unit) => {
    const last = (type: string) =>
      sent.findLast((c) => c.type === type && 'unit' in c && c.unit === unit);
    expect(last('fxKind')).toMatchObject({ kind: fx.kind });
    expect(last('fxOn')).toMatchObject({ on: false });
    expect(last('fxBeats')).toMatchObject({ beats: fx.beats });
    expect(last('fxAmount')).toMatchObject({ amount: fx.amount });
    for (const n of [0, 1]) {
      const change = sent.findLast((c) => c.type === 'fxDeck' && c.unit === unit && c.deck === n);
      expect(change).toMatchObject({ on: fx.decks[n] });
    }
  });
}

it('measures, reports and puts everything back', async () => {
  const done = runStressTest();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(useStressStore.getState().left).toBeLessThan(30);
  expect(engine.resetStats).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(30_000);
  await done;
  expect(useStressStore.getState()).toMatchObject({ left: null, result: { stats } });
  expectEverythingBack();
});

it('puts everything back when it is stopped, and reports nothing', async () => {
  const done = runStressTest();
  await vi.advanceTimersByTimeAsync(5000);
  stopStressTest();
  await vi.advanceTimersByTimeAsync(3000);
  await done;
  expect(useStressStore.getState()).toEqual({ left: null, result: null });
  expectEverythingBack();
});

it('puts everything back when the engine refuses something', async () => {
  vi.mocked(engine.play).mockRejectedValueOnce(new Error('gone'));
  const done = runStressTest();
  await vi.advanceTimersByTimeAsync(5000);
  await done;
  expect(useStressStore.getState()).toEqual({ left: null, result: null });
  expectEverythingBack();
});

it('never starts while something plays, records or is missing', async () => {
  const recording = { seconds: 1, missed: 0 };
  expect(stressBlocker({ decks: [deck(), deck()], recording: null })).toBeNull();
  expect(stressBlocker({ decks: [deck()], recording: null })).toMatch(/both decks/);
  expect(stressBlocker({ decks: [deck(), deck()], recording })).toMatch(/recording/);
  useEngineStore.setState({ decks: [deck(), deck({ playing: true })] });
  await runStressTest();
  expect(engine.setMixer).not.toHaveBeenCalled();
});
