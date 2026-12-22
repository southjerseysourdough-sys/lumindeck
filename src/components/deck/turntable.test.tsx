import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import type { DeckSnapshot } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';
import { Turntable } from './turntable';

vi.mock('@/lib/engine/client', () => ({
  engine: {
    setPitch: vi.fn(() => Promise.resolve(null)),
    scratchGrab: vi.fn(() => Promise.resolve(null)),
    scratchRelease: vi.fn(() => Promise.resolve(null)),
  },
  errorMessage: String,
}));

const snapshot: DeckSnapshot = {
  trackId: 1,
  playing: false,
  position: 0,
  rate: 0,
  framesReady: 480_000,
  framesTotal: 480_000,
  loading: false,
  engineTimeNs: 0,
  sampleRate: 48_000,
  pitch: 1,
};

const onTogglePlay = vi.fn();

function renderDeck(loaded = true) {
  return render(
    <Turntable
      deck={0}
      letter="A"
      title="Song"
      loaded={loaded}
      playing={false}
      onTogglePlay={onTogglePlay}
    />,
  );
}

const lastPitch = () => vi.mocked(engine.setPitch).mock.calls.at(-1);

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useEngineStore.setState({ decks: [] });
});

it('drives the motor from the pitch fader, with down as faster and Home as zero', async () => {
  useEngineStore.setState({ decks: [snapshot] });
  renderDeck();
  const fader = screen.getByRole('slider', { name: 'Deck A pitch' });
  fireEvent.keyDown(fader, { key: 'ArrowDown' });
  await waitFor(() => {
    expect(lastPitch()?.[1]).toBeCloseTo(1.0002);
  });
  fireEvent.keyDown(fader, { key: 'End' });
  await waitFor(() => {
    expect(lastPitch()?.[1]).toBeCloseTo(1.08);
  });
  fireEvent.keyDown(fader, { key: 'Home' });
  await waitFor(() => {
    expect(lastPitch()).toEqual([0, 1]);
  });
  expect(fader.getAttribute('aria-valuetext')).toBe('0.00 percent');
});

it('keeps the pitch offset across the speed switch and clamps it when the range narrows', async () => {
  useEngineStore.setState({ decks: [{ ...snapshot, pitch: 0.7 }] });
  renderDeck();
  // The switches show what the running engine is already doing.
  expect(screen.getByRole('button', { name: /plus or minus 50 percent/ })).toBeDefined();
  fireEvent.click(screen.getByRole('radio', { name: '45 rpm' }));
  await waitFor(() => {
    expect(lastPitch()?.[1]).toBeCloseTo(1.35 * 0.7);
  });
  fireEvent.click(screen.getByRole('button', { name: /pitch range/ }));
  await waitFor(() => {
    expect(lastPitch()?.[1]).toBeCloseTo(1.35 * 0.92);
  });
});

it('returns the fader to the accepted pitch when the engine refuses a change', async () => {
  vi.mocked(engine.setPitch).mockRejectedValueOnce(new Error('offline'));
  useEngineStore.setState({ decks: [snapshot] });
  renderDeck();
  const fader = screen.getByRole('slider', { name: 'Deck A pitch' });
  fireEvent.keyDown(fader, { key: 'End' });
  await waitFor(() => {
    expect(fader.getAttribute('aria-valuetext')).toBe('0.00 percent');
  });
});

it('grabs the record only when a track is loaded, and hides pitch until the engine reports', () => {
  const { unmount } = renderDeck(false);
  expect(screen.queryByRole('slider', { name: 'Deck A pitch' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Play' })).toHaveProperty('disabled', true);
  fireEvent.pointerDown(screen.getByRole('img', { name: 'Deck A record' }), { button: 0 });
  expect(engine.scratchGrab).not.toHaveBeenCalled();
  unmount();

  renderDeck();
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  expect(onTogglePlay).toHaveBeenCalledOnce();
  fireEvent.pointerDown(screen.getByRole('img', { name: 'Deck A record' }), { button: 0 });
  expect(engine.scratchGrab).toHaveBeenCalledWith(0);
});
