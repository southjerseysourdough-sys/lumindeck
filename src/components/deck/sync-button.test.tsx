import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import type { DeckSnapshot } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';
import {
  deckPitch,
  nextPitchRange,
  setPitchPercent,
  startPitchFollow,
  usePitchStore,
} from '@/stores/pitch';
import { useFactsStore } from '@/stores/waveforms';
import { SyncButton } from './sync-button';

vi.mock('@/lib/engine/client', () => ({
  engine: {
    sync: vi.fn(() => Promise.resolve(null)),
    setPitch: vi.fn(() => Promise.resolve(null)),
  },
  errorMessage: String,
}));

const deck = (change: Partial<DeckSnapshot> = {}) => {
  useEngineStore.setState({ decks: [{ trackId: 5, pitch: 1, ...change } as DeckSnapshot] });
};
const facts = { tempo: { bpm: 120, beats: [0, 0.5, 1], firstBar: 0 }, key: null, loudness: null };

let stop: () => void;
beforeEach(() => {
  deck();
  useFactsStore.setState({ decks: { 0: facts } });
  stop = startPitchFollow();
});
afterEach(() => {
  stop();
  cleanup();
  useEngineStore.setState({ decks: [] });
  useFactsStore.setState({ decks: {} });
  usePitchStore.setState({ decks: {} });
  vi.clearAllMocks();
});

it('switches sync, says who leads and needs beats', () => {
  const { rerender } = render(<SyncButton deck={0} letter="A" />);
  fireEvent.click(screen.getByRole('button', { name: 'Deck A sync' }));
  expect(engine.sync).toHaveBeenLastCalledWith(0, true);

  deck({ sync: true, following: true });
  rerender(<SyncButton deck={0} letter="A" />);
  expect(screen.getByRole('button').getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button'));
  expect(engine.sync).toHaveBeenLastCalledWith(0, false);

  deck({ leading: true });
  rerender(<SyncButton deck={0} letter="A" />);
  expect(screen.getByRole('button', { name: 'Deck A sync, leading' }).textContent).toBe('Lead');

  deck();
  useFactsStore.setState({ decks: { 0: null } });
  rerender(<SyncButton deck={0} letter="A" />);
  expect(screen.getByRole<HTMLButtonElement>('button').disabled).toBe(true);
});

it('moves the pitch fader along and lets it take over from there', async () => {
  setPitchPercent(0, 2);
  await Promise.resolve();
  deck({ sync: true, following: true, pitch: 0.96 });
  expect(deckPitch(0)).toEqual({ speed: 33, range: 8, percent: -4 });
  // Out of the range that was set, so the scale grows with it.
  deck({ sync: true, following: true, pitch: 1.12 });
  expect(deckPitch(0)).toEqual({ speed: 33, range: 16, percent: 12 });

  // Another scale is not another pitch.
  vi.mocked(engine.setPitch).mockClear();
  nextPitchRange(0);
  expect(deckPitch(0)).toEqual({ speed: 33, range: 50, percent: 12 });
  nextPitchRange(0);
  expect(deckPitch(0).range).toBe(50);
  expect(engine.setPitch).not.toHaveBeenCalled();

  setPitchPercent(0, 2);
  await Promise.resolve();
  expect(engine.setPitch).toHaveBeenLastCalledWith(0, 1.02);
});
