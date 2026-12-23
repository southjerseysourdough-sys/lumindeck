import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { useKeysStore } from '@/stores/keys';
import { KeyMap } from './key-map';

const press = (code: string, key = code) => {
  fireEvent.keyDown(document.activeElement ?? document.body, { code, key });
  fireEvent.keyUp(document.activeElement ?? document.body, { code, key });
};
const click = (name: string) => {
  const button = screen.getByRole('button', { name });
  button.focus();
  fireEvent.click(button);
};
const keysOf = (id: 'loop' | 'sync' | 'cut') => useKeysStore.getState().bindings[id];

beforeEach(() => {
  useKeysStore.getState().reset();
  useKeysStore.getState().setOpen(true);
  render(<KeyMap />);
});
afterEach(() => {
  useKeysStore.getState().reset();
  useKeysStore.getState().setOpen(false);
});

it('gives a command another key and says which one lost it', () => {
  click('Change Q, Loop on or off');
  press('KeyS');
  expect(keysOf('loop')).toEqual(['KeyS']);
  expect(keysOf('sync')).toEqual([]);
  expect(screen.getByRole('status').textContent).toMatch(/S is now “Loop on or off”.*“Sync”/);
  click('Reset to defaults');
  expect(keysOf('sync')).toEqual(['KeyS']);
});

it('adds and removes keys, and refuses those the app needs', () => {
  click('Add a key for Loop on or off');
  press('Enter');
  expect(keysOf('loop')).toEqual(['KeyQ']);
  press('F9');
  expect(keysOf('loop')).toEqual(['KeyQ', 'F9']);
  click('Change D, Cut, while held');
  fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
  expect(keysOf('cut')).toEqual(['KeyF']);
});

it('ends a change with Escape, and closes with the next one', () => {
  click('Change Q, Loop on or off');
  press('Escape');
  expect(screen.queryByText('Press a key')).toBeNull();
  expect(useKeysStore.getState().open).toBe(true);
  press('Escape');
  expect(useKeysStore.getState().open).toBe(false);
});

it('shows what a pressed key does', () => {
  fireEvent.keyDown(screen.getByRole('dialog'), { code: 'KeyV', key: 'v' });
  const lit = document.querySelector<HTMLElement>('[data-pressed]');
  expect(lit && within(lit).getByText('Spinback')).toBeTruthy();
  press('Slash', '/');
  expect(useKeysStore.getState().open).toBe(false);
});
