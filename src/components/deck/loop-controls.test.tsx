import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import type { DeckSnapshot } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';
import { beatJump, loopIn, loopOut, resizeLoop, toggleLoop, useLoopsStore } from '@/stores/loops';
import { useFactsStore } from '@/stores/waveforms';
import { LoopControls } from './loop-controls';

vi.mock('@/lib/engine/client', () => {
  const ok = () => vi.fn(() => Promise.resolve(null));
  return {
    engine: { setLoop: ok(), endRoll: ok(), exitLoop: ok(), reloop: ok(), beatJump: ok() },
    errorMessage: String,
  };
});

/** Half a second from beat to beat, like 120 BPM. */
const beats = Array.from({ length: 200 }, (_, n) => n / 2);
const deck = (change: Partial<DeckSnapshot> = {}) => {
  const base = { trackId: 5, sampleRate: 1000, loopStart: 0, loopEnd: 0, looping: false };
  useEngineStore.setState({
    decks: [{ ...base, position: 10_040, ...change } as DeckSnapshot],
  });
};
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const press = (name: string) => {
  fireEvent.click(button(name));
};

beforeEach(() => {
  HTMLElement.prototype.setPointerCapture = vi.fn();
  deck();
  useFactsStore.setState({
    decks: { 0: { tempo: { bpm: 120, beats, firstBar: 0 }, key: null, loudness: null } },
  });
});
afterEach(() => {
  cleanup();
  useEngineStore.setState({ decks: [] });
  useFactsStore.setState({ decks: {} });
  useLoopsStore.setState({ beats: {}, starts: {}, rolls: [] });
  vi.clearAllMocks();
});

it('loops four beats from the nearest beat, changes their number and leaves', () => {
  const { rerender } = render(<LoopControls deck={0} letter="A" />);
  press('Deck A loop');
  expect(engine.setLoop).toHaveBeenLastCalledWith(0, 10, 12, false);

  deck({ looping: true, loopStart: 10_000, loopEnd: 12_000 });
  rerender(<LoopControls deck={0} letter="A" />);
  press('Deck A halve the loop');
  expect(engine.setLoop).toHaveBeenLastCalledWith(0, 10, 11, false);
  expect(screen.getByRole('status').textContent).toBe('2');
  press('Deck A loop');
  expect(engine.exitLoop).toHaveBeenCalledWith(0);

  deck({ loopStart: 10_000, loopEnd: 12_000 });
  rerender(<LoopControls deck={0} letter="A" />);
  press('Deck A back into the last loop');
  expect(engine.reloop).toHaveBeenCalledWith(0);
});

it('rolls only while held and keeps rolling when the length changes', () => {
  render(<LoopControls deck={0} letter="A" />);
  const roll = button('Deck A roll');
  fireEvent.pointerDown(roll, { button: 0, pointerId: 1 });
  expect(engine.setLoop).toHaveBeenLastCalledWith(0, 10, 12, true);
  deck({ looping: true, loopStart: 10_000, loopEnd: 12_000 });
  resizeLoop(0, -1);
  expect(engine.setLoop).toHaveBeenLastCalledWith(0, 10, 11, true);
  expect(engine.endRoll).not.toHaveBeenCalled();
  fireEvent.lostPointerCapture(roll, { pointerId: 1 });
  expect(engine.endRoll).toHaveBeenCalledWith(0);
});

it('takes in and out on the beat, never shorter than one', () => {
  loopOut(0);
  loopIn(0);
  loopOut(0);
  expect(engine.setLoop).toHaveBeenCalledTimes(1);
  expect(engine.setLoop).toHaveBeenLastCalledWith(0, 10, 10.5, false);
  loopIn(0);
  deck({ position: 11_460 });
  loopOut(0);
  expect(engine.setLoop).toHaveBeenLastCalledWith(0, 10, 11.5, false);
  expect(useLoopsStore.getState().beats[0]).toBe(3);

  // A start belongs to the track it was put on.
  loopIn(0);
  deck({ trackId: 6, position: 20_000 });
  loopOut(0);
  expect(engine.setLoop).toHaveBeenCalledTimes(2);
});

it('loops what lies behind the press on a deck in reverse', () => {
  deck({ reverse: true });
  toggleLoop(0);
  expect(engine.setLoop).toHaveBeenLastCalledWith(0, 8, 10, false);
  loopIn(0);
  deck({ reverse: true, position: 8_530 });
  loopOut(0);
  expect(engine.setLoop).toHaveBeenLastCalledWith(0, 8.5, 10, false);
  expect(useLoopsStore.getState().beats[0]).toBe(3);
});

it('jumps by the loop length', () => {
  beatJump(0, 1);
  expect(vi.mocked(engine.beatJump).mock.calls[0]?.[1]).toBeCloseTo(2);
  resizeLoop(0, 1);
  beatJump(0, -1);
  expect(vi.mocked(engine.beatJump).mock.calls[1]?.[1]).toBeCloseTo(-4);
});

it('offers only what works without a beat grid', () => {
  useFactsStore.setState({ decks: { 0: null } });
  render(<LoopControls deck={0} letter="A" />);
  for (const name of ['loop', 'roll', 'jump back', 'jump ahead', 'loop out']) {
    expect(button(`Deck A ${name}`).disabled).toBe(true);
  }
  loopIn(0);
  deck({ position: 11_460 });
  loopOut(0);
  expect(engine.setLoop).toHaveBeenLastCalledWith(0, 10.04, 11.46, false);
});
