import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import { useEngineStore } from '@/stores/engine';
import { KeyControls } from './key-controls';

vi.mock('@/lib/engine/client', () => ({
  engine: {
    setKeyLock: vi.fn(() => Promise.resolve(null)),
    setKeyShift: vi.fn(() => Promise.resolve(null)),
  },
  errorMessage: String,
}));

function setDeck(keyLock: boolean, keyShift: number) {
  useEngineStore.setState({
    decks: [
      {
        trackId: 1,
        playing: false,
        position: 0,
        rate: 0,
        framesReady: 1,
        framesTotal: 1,
        loading: false,
        engineTimeNs: 0,
        sampleRate: 48_000,
        pitch: 1,
        keyLock,
        keyShift,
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
      },
    ],
  });
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useEngineStore.setState({ decks: [] });
});

it('starts from the engine state and switches key lock', async () => {
  setDeck(true, 0);
  render(<KeyControls deck={0} letter="A" />);
  const lock = screen.getByRole('button', { name: 'Deck A key lock' });
  expect(lock.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(lock);
  await waitFor(() => {
    expect(engine.setKeyLock).toHaveBeenCalledWith(0, false);
  });
});

it('steps the key by semitones, stops at an octave and resets', async () => {
  setDeck(false, 11);
  render(<KeyControls deck={0} letter="A" />);
  const up = screen.getByRole<HTMLButtonElement>('button', { name: 'Deck A key up a semitone' });
  fireEvent.click(up);
  await waitFor(() => {
    expect(engine.setKeyShift).toHaveBeenLastCalledWith(0, 12);
  });
  expect(up.disabled).toBe(true);
  fireEvent.doubleClick(screen.getByText('+12'));
  await waitFor(() => {
    expect(engine.setKeyShift).toHaveBeenLastCalledWith(0, 0);
  });
});

it('goes back when the engine refuses', async () => {
  vi.mocked(engine.setKeyLock).mockRejectedValueOnce(new Error('busy'));
  setDeck(false, 0);
  render(<KeyControls deck={0} letter="A" />);
  const lock = screen.getByRole('button', { name: 'Deck A key lock' });
  fireEvent.click(lock);
  expect(lock.getAttribute('aria-pressed')).toBe('true');
  await waitFor(() => {
    expect(lock.getAttribute('aria-pressed')).toBe('false');
  });
});
