import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import type { DeckSnapshot } from '@/lib/engine/types';
import { useCuesStore } from '@/stores/cues';
import { useEngineStore } from '@/stores/engine';
import { CuePads } from './cue-pads';

vi.mock('@/lib/engine/client', () => ({
  engine: {
    cue: vi.fn(() => Promise.resolve(null)),
    cueEnd: vi.fn(() => Promise.resolve(null)),
    hotCue: vi.fn(() => Promise.resolve(null)),
    saveHotCue: vi.fn(() => Promise.resolve(null)),
  },
  errorMessage: String,
}));

beforeEach(() => {
  HTMLElement.prototype.setPointerCapture = vi.fn();
  useEngineStore.setState({
    decks: [{ trackId: 5, position: 0, sampleRate: 48_000 } as DeckSnapshot],
  });
  const cues = [{ seconds: 65, end: null }, null, null, null, null, null, null, null];
  useCuesStore.setState({ decks: { 0: { trackId: 5, cues } }, held: [] });
});
afterEach(() => {
  cleanup();
  useEngineStore.setState({ decks: [] });
  useCuesStore.setState({ decks: {}, held: [] });
  vi.clearAllMocks();
});

it('holds a cue for as long as the pad is down, and clears with the right button', () => {
  render(<CuePads deck={0} letter="A" />);
  const pad = screen.getByRole('button', { name: /hot cue 1 at/ });
  fireEvent.pointerDown(pad, { button: 0, pointerId: 1 });
  expect(engine.hotCue).toHaveBeenCalledWith(0, { seconds: 65, end: null }, true);
  fireEvent.lostPointerCapture(pad, { pointerId: 1 });
  expect(engine.cueEnd).toHaveBeenCalledWith(0);

  fireEvent.keyDown(pad, { key: 'Enter' });
  fireEvent.keyDown(pad, { key: 'Enter', repeat: true });
  fireEvent.keyUp(pad, { key: 'Enter' });
  expect(engine.hotCue).toHaveBeenCalledTimes(2);
  expect(engine.cueEnd).toHaveBeenCalledTimes(2);

  fireEvent.pointerDown(pad, { button: 2 });
  expect(engine.hotCue).toHaveBeenCalledTimes(2);
  fireEvent.contextMenu(pad);
  expect(screen.getByRole('button', { name: 'Deck A: set hot cue 1' })).toBeDefined();
});

it('is out of reach without a track', () => {
  useEngineStore.setState({ decks: [{ trackId: 0 } as DeckSnapshot] });
  useCuesStore.setState({ decks: {} });
  render(<CuePads deck={0} letter="A" />);
  for (const pad of screen.getAllByRole<HTMLButtonElement>('button')) {
    expect(pad.disabled).toBe(true);
  }
});
