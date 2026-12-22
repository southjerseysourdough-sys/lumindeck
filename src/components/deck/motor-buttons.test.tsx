import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import type { DeckSnapshot } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';
import { MotorButtons } from './motor-buttons';

vi.mock('@/lib/engine/client', () => ({
  engine: {
    reverse: vi.fn(() => Promise.resolve(null)),
    brake: vi.fn(() => Promise.resolve(null)),
    spinback: vi.fn(() => Promise.resolve(null)),
  },
  errorMessage: String,
}));

const deck = (change: Partial<DeckSnapshot>) => {
  const still = { trackId: 5, playing: false, rate: 0, reverse: false };
  useEngineStore.setState({ decks: [{ ...still, ...change } as DeckSnapshot] });
  cleanup();
  render(<MotorButtons deck={0} letter="A" />);
};
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

afterEach(() => {
  cleanup();
  useEngineStore.setState({ decks: [] });
  vi.clearAllMocks();
});

it('switches reverse from what the engine says', () => {
  deck({});
  fireEvent.click(button('Deck A reverse'));
  expect(engine.reverse).toHaveBeenLastCalledWith(0, true);
  deck({ reverse: true });
  expect(button('Deck A reverse').getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(button('Deck A reverse'));
  expect(engine.reverse).toHaveBeenLastCalledWith(0, false);
});

it('offers brake and spinback only while the record moves', () => {
  deck({});
  expect(button('Deck A brake').disabled).toBe(true);
  expect(button('Deck A spinback').disabled).toBe(true);
  deck({ playing: true, rate: 1 });
  fireEvent.click(button('Deck A brake'));
  expect(engine.brake).toHaveBeenCalledWith(0);
  // Still sliding, so it can be picked up.
  deck({ rate: 0.4 });
  fireEvent.click(button('Deck A spinback'));
  expect(engine.spinback).toHaveBeenCalledWith(0);
});
