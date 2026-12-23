import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CloseQuestion } from './close-question';

const { invoke, heard } = vi.hoisted(() => ({
  invoke: vi.fn<(command: string, args?: unknown) => Promise<unknown>>(() => Promise.resolve(null)),
  heard: new Map<string, () => void>(),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke, Channel: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: (name: string, tell: () => void) => {
    heard.set(name, tell);
    return Promise.resolve(() => heard.delete(name));
  },
}));

beforeEach(() => {
  invoke.mockClear();
  render(<CloseQuestion />);
  expect(screen.queryByRole('dialog')).toBeNull();
  act(() => heard.get('close-asked')?.());
});
afterEach(cleanup);

it('stays open, and says so, so that it is asked again next time', () => {
  fireEvent.click(screen.getByRole('button', { name: 'Keep it open' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(invoke.mock.calls.map(([command]) => command)).toEqual(['stay_open']);
});

it('closes the app', () => {
  fireEvent.click(screen.getByRole('button', { name: 'Close the app' }));
  expect(invoke.mock.calls.map(([command]) => command)).toEqual(['quit']);
});
