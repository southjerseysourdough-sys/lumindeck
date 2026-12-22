import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import type { DeckSnapshot, MixerSnapshot } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';
import { useToneStore } from '@/stores/tone';
import { useFactsStore, useNotationStore } from '@/stores/waveforms';
import { TrackFacts } from './track-facts';

const live = (pitch: number, keyShift: number) => {
  useEngineStore.setState({ decks: [{ pitch, keyShift } as DeckSnapshot] });
};
const text = (name: string | RegExp) => screen.getByRole('status', { name }).textContent;

beforeEach(() => {
  useNotationStore.setState({ notation: 'camelot' });
  live(1, 0);
});
afterEach(() => {
  cleanup();
  useFactsStore.setState({ decks: {} });
  useEngineStore.setState({ decks: [], mixer: null });
  useToneStore.setState({ kills: {}, levels: {} });
  vi.restoreAllMocks();
});

it('follows the pitch fader and the key shift, and switches notation', () => {
  const tempo = { bpm: 125, beats: [], firstBar: 0 };
  useFactsStore.setState({
    decks: { 0: { tempo, key: { tonic: 9, minor: true }, loudness: null } },
  });
  render(<TrackFacts deck={0} letter="A" />);
  expect(text('Deck A tempo')).toBe('125.00');
  expect(screen.getByRole('button').textContent).toBe('8A');
  act(() => {
    live(1.04, 3);
  });
  expect(text('Deck A tempo')).toBe('130.00');
  expect(screen.getByRole('button').textContent).toBe('5A');
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByRole('button').textContent).toBe('Cm');
});

it('says when it is still working and when there is nothing to show', () => {
  useFactsStore.setState({ decks: { 0: null } });
  render(<TrackFacts deck={0} letter="A" />);
  expect(screen.getByText('Analysing')).toBeTruthy();
  act(() => {
    useFactsStore.setState({ decks: { 0: { tempo: null, key: null, loudness: null } } });
  });
  expect(screen.queryByText('Analysing')).toBeNull();
  expect(text('Deck A tempo')).toBe('–');
  expect(text('Deck A key')).toBe('–');
});

it('offers the matching trim and only sets it when asked', () => {
  const send = vi.spyOn(engine, 'setMixer').mockResolvedValue(null);
  const mixer = { channels: [{ trimDb: 0 }] } as unknown as MixerSnapshot;
  useEngineStore.setState({ mixer });
  useFactsStore.setState({ decks: { 0: { tempo: null, key: null, loudness: -8.52 } } });
  render(<TrackFacts deck={0} letter="A" />);
  const match = screen.getByRole('button', { name: /channel A trim/ });
  expect(match.textContent).toBe('−2.5');
  expect(match.getAttribute('aria-pressed')).toBe('false');
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(match);
  expect(send).toHaveBeenCalledWith({ type: 'trim', deck: 0, db: -2.5 });
  expect(match.getAttribute('aria-pressed')).toBe('true');
});
