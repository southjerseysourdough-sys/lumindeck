import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import { startMotorSync, usePlatterStore } from '@/stores/platter';
import { useSettingsStore } from '@/stores/settings';
import { Settings } from './settings';
import { PlatterSettings } from './platter-settings';

vi.mock('@/lib/engine/client', () => ({
  engine: { setMotor: vi.fn(() => Promise.resolve(null)) },
  errorMessage: String,
}));

afterEach(() => {
  cleanup();
  usePlatterStore.getState().reset();
  vi.clearAllMocks();
});

it('changes stroke and motor at once and resets them', async () => {
  const stop = startMotorSync();
  await waitFor(() => {
    expect(engine.setMotor).toHaveBeenLastCalledWith(0, 0.9);
  });
  render(<PlatterSettings />);
  const reset = screen.getByRole<HTMLButtonElement>('button', { name: 'Reset to defaults' });
  expect(reset.disabled).toBe(true);

  fireEvent.click(screen.getByRole('radio', { name: /Left and right/ }));
  fireEvent.keyDown(screen.getByRole('slider', { name: 'Sensitivity' }), { key: 'ArrowRight' });
  fireEvent.keyDown(screen.getByRole('slider', { name: 'Scratch speed' }), { key: 'ArrowRight' });
  expect(usePlatterStore.getState()).toMatchObject({
    axis: 'horizontal',
    degrees: 50,
    keySpeed: 1.6,
  });
  // Neither is any of the engine's business.
  expect(engine.setMotor).toHaveBeenCalledTimes(1);

  const start = screen.getByRole('slider', { name: 'Start time' });
  expect(start.getAttribute('aria-valuetext')).toBe('Instant');
  fireEvent.keyDown(start, { key: 'End' });
  fireEvent.keyDown(screen.getByRole('slider', { name: 'Brake time' }), { key: 'Home' });
  await waitFor(() => {
    expect(engine.setMotor).toHaveBeenLastCalledWith(2, 0.1);
  });

  fireEvent.click(reset);
  await waitFor(() => {
    expect(engine.setMotor).toHaveBeenLastCalledWith(0, 0.9);
  });
  expect(usePlatterStore.getState()).toMatchObject({
    axis: 'vertical',
    degrees: 45,
    keySpeed: 1.5,
  });
  stop();
});

it('opens on the direction that is chosen', () => {
  usePlatterStore.getState().change({ axis: 'horizontal' });
  useSettingsStore.getState().show('platters');
  render(<Settings />);
  expect(document.activeElement).toBe(screen.getByRole('radio', { name: /Left and right/ }));
});

it('turns the test record with the setting and says how far', () => {
  render(<PlatterSettings />);
  fireEvent.pointerDown(screen.getByRole('img', { name: 'Test record' }), { button: 0 });
  const event = new MouseEvent('onpointerrawupdate' in window ? 'pointerrawupdate' : 'pointermove');
  Object.defineProperties(event, { movementX: { value: 0 }, movementY: { value: -400 } });
  document.dispatchEvent(event);
  fireEvent.pointerUp(document, { button: 0 });
  expect(screen.getByText(/0\.50 turns, 0\.90 s/)).toBeDefined();
});
