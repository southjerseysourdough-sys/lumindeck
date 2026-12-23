import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useEngineStore } from '@/stores/engine';
import { usePerformanceStore } from '@/stores/performance';
import { mixerSnapshot } from '@/test/mixer';
import { Crossfader } from './crossfader';

vi.mock('@/lib/engine/client', () => ({ engine: {}, errorMessage: String }));

const CAP = 20;
const rest = () => usePerformanceStore.getState().rest;

beforeEach(() => {
  useEngineStore.setState({ mixer: mixerSnapshot() });
  usePerformanceStore.setState({ synced: true, rest: 0 });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useEngineStore.setState({ mixer: null });
  usePerformanceStore.setState(usePerformanceStore.getInitialState());
});

/** From end to end the cap travels 200 px. jsdom has no layout and no pointer events with a place. */
function setUp() {
  render(<Crossfader initial={0} />);
  const cap = screen.getByRole('slider', { name: 'Crossfader' });
  const root = cap.closest<HTMLElement>('.gear-cross');
  if (!root) throw new Error('no crossfader');
  root.setPointerCapture = vi.fn();
  vi.spyOn(root, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 200 + CAP, 46));
  vi.spyOn(cap, 'offsetWidth', 'get').mockReturnValue(CAP);
  let time = 0;
  const mouse = (type: string, target: Element, clientX: number, shiftKey = false) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, shiftKey });
    Object.defineProperties(event, {
      pointerId: { value: 1 },
      timeStamp: { value: (time += 10) },
    });
    fireEvent(target, event);
  };
  return { cap, root, mouse };
}

it('goes with the mouse from where it was taken, right to B and left to A', () => {
  const { cap, root, mouse } = setUp();
  // Taken near its edge: it stays where it is.
  mouse('pointerdown', cap, 218);
  expect(rest()).toBe(0);
  mouse('pointermove', root, 219);
  expect(rest()).toBeCloseTo(0.01);
  mouse('pointerrawupdate', root, 168);
  expect(rest()).toBeCloseTo(-0.5);
  mouse('pointermove', root, 0);
  expect(rest()).toBe(-1);
  mouse('pointermove', root, 268);
  expect(rest()).toBeCloseTo(0.5);
  mouse('pointerup', root, 268);
  mouse('pointermove', root, 200);
  expect(rest()).toBeCloseTo(0.5);
});

it('moves a quarter as far with Shift, without a jump when that changes', () => {
  const { cap, root, mouse } = setUp();
  mouse('pointerdown', cap, 210);
  mouse('pointermove', root, 230);
  expect(rest()).toBeCloseTo(0.2);
  mouse('pointermove', root, 230, true);
  expect(rest()).toBeCloseTo(0.2);
  mouse('pointermove', root, 250, true);
  expect(rest()).toBeCloseTo(0.25);
  mouse('pointermove', root, 250);
  expect(rest()).toBeCloseTo(0.25);
  mouse('pointermove', root, 260);
  expect(rest()).toBeCloseTo(0.35);
});

it('comes to a click beside it, moves with the wheel and centers on a double click', () => {
  const { cap, root, mouse } = setUp();
  mouse('pointerdown', root, 160);
  expect(rest()).toBeCloseTo(-0.5);
  mouse('pointerup', root, 160);
  const wheel = createEvent.wheel(root, { deltaY: -100 });
  fireEvent(root, wheel);
  expect(wheel.defaultPrevented).toBe(true);
  expect(rest()).toBeCloseTo(-0.46);
  fireEvent.wheel(root, { deltaX: 100, shiftKey: true });
  expect(rest()).toBeCloseTo(-0.47);
  // Twice beside the cap only brings it there.
  mouse('pointerdown', root, 260);
  mouse('pointerup', root, 260);
  mouse('pointerdown', cap, 260);
  mouse('pointerup', root, 260);
  fireEvent.doubleClick(root);
  expect(rest()).toBeCloseTo(0.5);
  mouse('pointerdown', cap, 260);
  mouse('pointerup', root, 260);
  fireEvent.doubleClick(root);
  expect(rest()).toBe(0);
});
