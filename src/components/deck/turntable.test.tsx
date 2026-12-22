import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import type { DeckSnapshot } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';
import { bendRatio, usePerformanceStore } from '@/stores/performance';
import { usePitchStore } from '@/stores/pitch';
import { usePlatterStore } from '@/stores/platter';
import { Turntable } from './turntable';

vi.mock('@/lib/engine/client', () => ({
  engine: {
    seek: vi.fn(() => Promise.resolve(null)),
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

/** jsdom has no movementY, so set it on the event by hand. */
function pull(movementY: number) {
  const event = new MouseEvent('onpointerrawupdate' in window ? 'pointerrawupdate' : 'pointermove');
  Object.defineProperties(event, { movementX: { value: 0 }, movementY: { value: movementY } });
  document.dispatchEvent(event);
}

const lastPitch = () => vi.mocked(engine.setPitch).mock.calls.at(-1);

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useEngineStore.setState({ decks: [] });
  usePitchStore.setState({ decks: {} });
  usePlatterStore.setState({ modes: {} });
  usePerformanceStore.setState(usePerformanceStore.getInitialState());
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

it('nudges a playing deck with the wheel and lets go when the wheel rests', async () => {
  useEngineStore.setState({ decks: [{ ...snapshot, playing: true }] });
  renderDeck();
  const record = screen.getByRole('img', { name: 'Deck A record' });
  // Taking the event keeps the page from scrolling along.
  expect(fireEvent.wheel(record, { deltaY: -100 })).toBe(false);
  expect(bendRatio(usePerformanceStore.getState(), 0)).toBeGreaterThan(1);
  fireEvent.wheel(record, { deltaY: 100 });
  expect(bendRatio(usePerformanceStore.getState(), 0)).toBeLessThan(1);
  await waitFor(() => {
    expect(bendRatio(usePerformanceStore.getState(), 0)).toBe(1);
  });
  expect(engine.seek).not.toHaveBeenCalled();
});

it('moves a stopped record in fine steps with the wheel', () => {
  useEngineStore.setState({ decks: [{ ...snapshot, position: 48_000 }] });
  renderDeck();
  const record = screen.getByRole('img', { name: 'Deck A record' });
  fireEvent.wheel(record, { deltaY: -100 });
  fireEvent.wheel(record, { deltaY: -100 });
  const seeks = vi.mocked(engine.seek).mock.calls.map(([, seconds]) => seconds.toFixed(2));
  expect(seeks).toEqual(['1.02', '1.04']);
  expect(bendRatio(usePerformanceStore.getState(), 0)).toBe(1);
});

it('nudges a playing deck from the rim, and from the whole platter in CDJ mode', async () => {
  useEngineStore.setState({ decks: [{ ...snapshot, playing: true }] });
  renderDeck();
  const bend = () => bendRatio(usePerformanceStore.getState(), 0);
  const record = screen.getByRole('img', { name: 'Deck A record' });
  fireEvent.pointerDown(screen.getByTestId('rim-A'), { button: 0 });
  pull(-60);
  await waitFor(() => {
    expect(bend()).toBeGreaterThan(1);
  });
  fireEvent.pointerUp(document, { button: 0 });
  expect(bend()).toBe(1);
  expect(engine.scratchGrab).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Deck A platter mode: vinyl' }));
  expect(screen.getByRole('button', { name: 'Deck A platter mode: CDJ' })).toBeDefined();
  fireEvent.pointerDown(record, { button: 0 });
  pull(60);
  await waitFor(() => {
    expect(bend()).toBeLessThan(1);
  });
  // Esc lets go; what the hand does after that no longer counts.
  usePerformanceStore.getState().releaseAll();
  pull(60);
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect(bend()).toBe(1);
  expect(engine.scratchGrab).not.toHaveBeenCalled();
  expect(engine.seek).not.toHaveBeenCalled();
});

it('finds a spot in fine steps on a stopped deck in CDJ mode', async () => {
  usePlatterStore.setState({ modes: { 0: 'cdj' } });
  useEngineStore.setState({ decks: [{ ...snapshot, position: 48_000 }] });
  renderDeck();
  fireEvent.pointerDown(screen.getByRole('img', { name: 'Deck A record' }), { button: 0 });
  pull(-100);
  pull(-100);
  await waitFor(() => {
    expect(vi.mocked(engine.seek).mock.calls.at(-1)?.[1]).toBeCloseTo(1.045);
  });
  fireEvent.pointerUp(document, { button: 0 });
  expect(engine.scratchGrab).not.toHaveBeenCalled();
});
