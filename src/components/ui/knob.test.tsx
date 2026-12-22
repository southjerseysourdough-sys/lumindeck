import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Knob } from './knob';

afterEach(cleanup);

function setup(value: number) {
  const change = vi.fn();
  render(
    <Knob
      label="Low"
      legend="Low"
      min={-26}
      max={6}
      resetValue={0}
      value={value}
      onValueChange={change}
    />,
  );
  const knob = screen.getByRole('slider', { name: 'Low' });
  knob.setPointerCapture = vi.fn();
  const drag = (pixelsUp: number) => {
    fireEvent.pointerDown(knob, { button: 0, pointerId: 1, clientY: 500 });
    fireEvent.pointerMove(knob, { pointerId: 1, clientY: 500 - pixelsUp });
    fireEvent.pointerUp(knob, { pointerId: 1 });
  };
  return { change, knob, drag };
}

it('stands upright at its centre although the range is uneven', () => {
  const { knob, drag, change } = setup(0);
  expect(knob.style.getPropertyValue('--knob-turn')).toBe('0.00deg');
  drag(75);
  expect(change).toHaveBeenLastCalledWith(6);
  drag(-75);
  expect(change).toHaveBeenLastCalledWith(-26);
});

it('clicks into the centre when a drag comes close', () => {
  const { drag, change } = setup(6);
  drag(-73);
  expect(change).toHaveBeenLastCalledWith(0);
});

it('steps with the arrow keys and resets on double-click', () => {
  const { knob, change } = setup(3);
  fireEvent.keyDown(knob, { key: 'ArrowUp' });
  expect(change).toHaveBeenLastCalledWith(4);
  fireEvent.keyDown(knob, { key: 'ArrowDown', shiftKey: true });
  expect(change).toHaveBeenLastCalledWith(2.9);
  fireEvent.doubleClick(knob);
  expect(change).toHaveBeenLastCalledWith(0);
});
