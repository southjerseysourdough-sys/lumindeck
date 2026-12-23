import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { DeckSnapshot } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';
import { PositionBar } from './position-bar';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  useEngineStore.setState({ decks: [] });
});

it('updates the accessible duration on replacement and clears the position on eject', () => {
  vi.useFakeTimers();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);

  const track: DeckSnapshot = {
    trackId: 1,
    playing: false,
    position: 48_000,
    rate: 0,
    framesReady: 480_000,
    framesTotal: 480_000,
    loading: false,
    engineTimeNs: 0,
    sampleRate: 48_000,
    pitch: 1,
    keyLock: false,
    keyShift: 0,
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
  };
  const onSeek = vi.fn();
  useEngineStore.setState({ decks: [track] });
  const { rerender } = render(<PositionBar deck={0} disabled={false} onSeek={onSeek} />);
  const slider = screen.getByRole('slider', { name: 'Deck A track position' });

  act(() => {
    vi.advanceTimersToNextFrame();
  });
  expect(slider.getAttribute('aria-valuenow')).toBe('1');
  expect(slider.getAttribute('aria-valuemax')).toBe('10');

  useEngineStore.setState({
    decks: [{ ...track, trackId: 2, framesReady: 960_000, framesTotal: 960_000 }],
  });
  act(() => {
    vi.advanceTimersToNextFrame();
  });
  expect(slider.getAttribute('aria-valuenow')).toBe('1');
  expect(slider.getAttribute('aria-valuemax')).toBe('20');

  useEngineStore.setState({ decks: [] });
  rerender(<PositionBar deck={0} disabled onSeek={onSeek} />);
  act(() => {
    vi.advanceTimersToNextFrame();
  });
  expect(slider.getAttribute('aria-disabled')).toBe('true');
  expect(slider.getAttribute('aria-valuenow')).toBe('0');
  expect(slider.getAttribute('aria-valuemax')).toBe('0');
  expect(slider.getAttribute('aria-valuetext')).toBe('0:00.0');
});
