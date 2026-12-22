import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { DeckSnapshot } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';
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
  useEngineStore.setState({ decks: [] });
});

it('follows the pitch fader and the key shift, and switches notation', () => {
  const tempo = { bpm: 125, beats: [], firstBar: 0 };
  useFactsStore.setState({ decks: { 0: { tempo, key: { tonic: 9, minor: true } } } });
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
    useFactsStore.setState({ decks: { 0: { tempo: null, key: null } } });
  });
  expect(screen.queryByText('Analysing')).toBeNull();
  expect(text('Deck A tempo')).toBe('–');
  expect(text('Deck A key')).toBe('–');
});
