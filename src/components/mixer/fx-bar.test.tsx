import { Profiler } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import type { FxSnapshot } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';
import { mixerSnapshot } from '@/test/mixer';
import { FxBar } from './fx-bar';

vi.mock('@/lib/engine/client', () => ({
  engine: { setMixer: vi.fn(() => Promise.resolve(null)) },
  errorMessage: String,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useEngineStore.setState({ mixer: null });
});

function show(first: Partial<FxSnapshot> = {}) {
  const mixer = mixerSnapshot();
  useEngineStore.setState({
    mixer: { ...mixer, fx: mixer.fx.map((fx, unit) => (unit === 0 ? { ...fx, ...first } : fx)) },
  });
}

it('sends every change and shows what the engine does', () => {
  show();
  render(<FxBar deckCount={2} />);
  const unit = screen.getByRole('button', { name: 'FX 1' });
  fireEvent.click(unit);
  expect(engine.setMixer).toHaveBeenLastCalledWith({ type: 'fxOn', unit: 0, on: true });
  expect(unit.getAttribute('aria-pressed')).toBe('false');
  act(() => {
    show({ on: true });
  });
  expect(unit.getAttribute('aria-pressed')).toBe('true');

  fireEvent.change(screen.getByRole('combobox', { name: 'FX 1 effect' }), {
    target: { value: 'phaser' },
  });
  expect(engine.setMixer).toHaveBeenLastCalledWith({ type: 'fxKind', unit: 0, kind: 'phaser' });
  fireEvent.click(screen.getByRole('button', { name: 'FX 1 on deck B' }));
  expect(engine.setMixer).toHaveBeenLastCalledWith({ type: 'fxDeck', unit: 0, deck: 1, on: true });
  fireEvent.keyDown(screen.getByRole('slider', { name: 'FX 2 amount' }), { key: 'End' });
  expect(engine.setMixer).toHaveBeenLastCalledWith({ type: 'fxAmount', unit: 1, amount: 1 });
});

it('steps through the lengths the effect can have', () => {
  show({ beats: 0.5 });
  render(<FxBar deckCount={2} />);
  const longer = screen.getByRole<HTMLButtonElement>('button', { name: 'FX 1 longer' });
  fireEvent.click(longer);
  expect(engine.setMixer).toHaveBeenLastCalledWith({ type: 'fxBeats', unit: 0, beats: 0.75 });
  act(() => {
    show({ beats: 0.75 });
  });
  expect(screen.getByLabelText('FX 1 length in beats').textContent).toBe('3/4');
  act(() => {
    show({ beats: 4 });
  });
  expect(longer.disabled).toBe(true);
  act(() => {
    show({ kind: 'flanger', beats: 4 });
  });
  expect(longer.disabled).toBe(false);
});

it('stays still while the engine reports 60 times a second', () => {
  show();
  const renders = vi.fn();
  render(
    <Profiler id="fx" onRender={renders}>
      <FxBar deckCount={2} />
    </Profiler>,
  );
  renders.mockClear();
  for (let i = 0; i < 10; i += 1) {
    act(() => {
      show();
    });
  }
  expect(renders).not.toHaveBeenCalled();
});
