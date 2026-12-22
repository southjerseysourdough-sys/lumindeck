import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import { DEFAULT_FEEL, strokeSeconds } from '@/lib/performance/scratch';
import { usePerformanceStore } from '@/stores/performance';
import { useScratchGesture } from './use-scratch-gesture';

vi.mock('@/lib/engine/client', () => ({
  engine: {
    scratchGrab: vi.fn(() => Promise.resolve(null)),
    scratchMove: vi.fn(() => Promise.resolve(null)),
    scratchRelease: vi.fn(() => Promise.resolve(null)),
  },
  errorMessage: String,
}));

/** jsdom has no movementY, so set it on the event by hand. */
function move(movementY: number): MouseEvent {
  const event = new MouseEvent('onpointerrawupdate' in window ? 'pointerrawupdate' : 'pointermove');
  Object.defineProperty(event, 'movementY', { value: movementY });
  return event;
}

function Pad({ deck, enabled }: { deck: number; enabled: boolean }) {
  const { onPointerDownCapture } = useScratchGesture(deck, enabled);
  return <div data-testid="pad" onPointerDownCapture={onPointerDownCapture} />;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  usePerformanceStore.setState(usePerformanceStore.getInitialState());
});

it('grabs, moves and releases the record in order and focuses the deck', async () => {
  const { getByTestId } = render(<Pad deck={1} enabled />);
  fireEvent.pointerDown(getByTestId('pad'), { button: 0 });
  expect(usePerformanceStore.getState()).toMatchObject({ grabbedDeck: 1, focusDeck: 1 });
  act(() => {
    document.dispatchEvent(move(-40));
    document.dispatchEvent(new MouseEvent('pointerup', { button: 0 }));
  });
  await vi.waitFor(() => {
    expect(engine.scratchRelease).toHaveBeenCalledWith(1);
  });
  expect(engine.scratchGrab).toHaveBeenCalledWith(1);
  expect(engine.scratchMove).toHaveBeenCalledWith(1, strokeSeconds({ x: 0, y: -40 }, DEFAULT_FEEL));
  expect(usePerformanceStore.getState().grabbedDeck).toBeNull();
});

it('tells the engine before anything changes on screen', () => {
  const { getByTestId } = render(<Pad deck={1} enabled />);
  const focusWhenSent: number[] = [];
  vi.mocked(engine.scratchGrab).mockImplementationOnce(() => {
    focusWhenSent.push(usePerformanceStore.getState().focusDeck);
    return Promise.resolve(null);
  });
  fireEvent.pointerDown(getByTestId('pad'), { button: 0 });
  expect(focusWhenSent).toEqual([0]);
  expect(usePerformanceStore.getState().focusDeck).toBe(1);
});

it('lets go when Esc or blur releases everything', async () => {
  const { getByTestId } = render(<Pad deck={0} enabled />);
  fireEvent.pointerDown(getByTestId('pad'), { button: 0 });
  act(() => {
    usePerformanceStore.getState().releaseAll();
  });
  await vi.waitFor(() => {
    expect(engine.scratchRelease).toHaveBeenCalledWith(0);
  });
});

it('ignores an empty deck and other buttons', () => {
  const { getByTestId, rerender } = render(<Pad deck={0} enabled={false} />);
  fireEvent.pointerDown(getByTestId('pad'), { button: 0 });
  rerender(<Pad deck={0} enabled />);
  fireEvent.pointerDown(getByTestId('pad'), { button: 2 });
  expect(engine.scratchGrab).not.toHaveBeenCalled();
});
