import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import type { DeckSnapshot, MidiMessage } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';
import { receive, useMidiStore } from '@/stores/midi';
import { usePerformanceStore } from '@/stores/performance';
import { usePlatterStore } from '@/stores/platter';
import { measureTurn } from './jog';

vi.mock('@/lib/engine/client', () => {
  const call = () => vi.fn(() => Promise.resolve(null));
  return {
    engine: { scratchGrab: call(), scratchMove: call(), scratchRelease: call(), seek: call() },
    errorMessage: String,
  };
});

const wheel = (value: number): MidiMessage => ({
  device: 'Pad',
  channel: 1,
  kind: 'control',
  number: 33,
  value,
});
const plate = (value: number): MidiMessage => ({ ...wheel(value), kind: 'note', number: 54 });
const deck = (playing: boolean) =>
  ({
    trackId: 1,
    playing,
    position: 480_000,
    sampleRate: 48_000,
    framesTotal: 4_800_000,
  }) as DeckSnapshot;
const target = (id: 'turn' | 'touch') => ({ type: 'jog', id, deck: 0 }) as const;
const bend = () => usePerformanceStore.getState().heldBends.find((b) => b.code === 'midi:jog0');

it('measures a turn, whatever way the wheel counts', () => {
  const times = (count: number, value: number) => Array.from({ length: count }, () => value);
  expect(measureTurn(times(720, 65))).toEqual({ coding: 'offset', steps: 720 });
  expect(measureTurn(times(100, 61))).toEqual({ coding: 'offset', steps: -300 });
  expect(measureTurn(times(128, 1))).toEqual({ coding: 'wrapped', steps: 128 });
  expect(measureTurn([...times(50, 125), 2])).toEqual({ coding: 'wrapped', steps: -148 });
  expect(measureTurn(times(5, 65))).toBeNull();
  expect(measureTurn([])).toBeNull();
});

describe('a jog wheel', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useEngineStore.setState({ decks: [deck(true)] });
    const { learn } = useMidiStore.getState();
    learn('Pad', target('turn'));
    receive([wheel(65)]);
    vi.advanceTimersByTime(2000);
    // One step is no turn.
    expect(useMidiStore.getState().learning).not.toBeNull();
    for (let i = 0; i < 180; i += 1) receive([wheel(66)]);
    vi.advanceTimersByTime(1000);
    learn('Pad', target('touch'));
    receive([plate(127), plate(0)]);
    vi.advanceTimersByTime(300);
    expect(Object.keys(useMidiStore.getState().mappings.Pad ?? {})).toHaveLength(2);
    vi.clearAllMocks();
  });
  afterEach(() => {
    useMidiStore.setState({ mappings: {}, learning: null });
    useEngineStore.setState({ decks: [] });
    usePlatterStore.setState({ modes: {} });
    vi.useRealTimers();
  });

  it('holds the record under a hand, moves it as far as the wheel, and lets it go', async () => {
    receive([plate(127), wheel(64 + 45)]);
    receive([wheel(64 - 90)].map((m) => ({ ...m, value: 0 })));
    receive([plate(0)]);
    await vi.advanceTimersByTimeAsync(10);
    expect(engine.scratchGrab).toHaveBeenCalledTimes(1);
    const moved = vi.mocked(engine.scratchMove).mock.calls as unknown as [number, number][];
    // 360 steps are one turn of 1.8 s: 45 steps forward, 64 back.
    const sum = moved.reduce((total, [, seconds]) => total + seconds, 0);
    expect(sum).toBeCloseTo(((45 - 64) / 360) * 1.8);
    expect(engine.scratchRelease).toHaveBeenCalledTimes(1);
  });

  it('nudges from the side, and ends when the wheel rests', () => {
    for (let i = 0; i < 20; i += 1) {
      receive([wheel(70)]);
      vi.advanceTimersByTime(16);
    }
    expect(bend()?.amount).toBeGreaterThan(0);
    expect(bend()?.direction).toBe(1);
    vi.advanceTimersByTime(200);
    expect(bend()).toBeUndefined();
    expect(engine.scratchGrab).not.toHaveBeenCalled();
  });

  it('only nudges in CDJ mode, and finds a place on a deck that stands still', () => {
    usePlatterStore.setState({ modes: { 0: 'cdj' } });
    useEngineStore.setState({ decks: [deck(false)] });
    receive([plate(127), wheel(64 + 36)]);
    expect(engine.scratchGrab).not.toHaveBeenCalled();
    // A tenth of a turn, in fine steps: a tenth of that.
    expect(vi.mocked(engine.seek).mock.calls[0]).toEqual([0, 10 + 0.018]);
  });

  it('lets go when the wheel is given something else to do', async () => {
    receive([plate(127)]);
    useMidiStore.getState().learn('Pad', target('turn'));
    await vi.advanceTimersByTimeAsync(10);
    expect(engine.scratchRelease).toHaveBeenCalledTimes(1);
  });
});
