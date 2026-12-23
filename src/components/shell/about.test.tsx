import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useEngineStore } from '@/stores/engine';
import { outputState } from '@/test/output';
import { About } from './about';

const { invoke } = vi.hoisted(() => ({
  invoke: vi.fn<(command: string, args?: unknown) => Promise<unknown>>(),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke, Channel: vi.fn() }));

const show = (updates: boolean) => {
  useEngineStore.setState({
    appInfo: {
      name: 'Lumindeck',
      version: '1.0.0',
      output: outputState,
      deckCount: 2,
      libraryError: null,
      updates,
    },
  });
  render(<About />);
};

beforeEach(() => {
  invoke.mockReset();
});
afterEach(() => {
  cleanup();
  useEngineStore.setState({ appInfo: null });
});

it('has nothing about updates in a build without a key', () => {
  show(false);
  expect(screen.getByText('Lumindeck 1.0.0')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /update/ })).toBeNull();
});

it('finds an update and installs it', async () => {
  show(true);
  invoke.mockResolvedValueOnce(null);
  fireEvent.click(screen.getByRole('button', { name: 'Look for updates' }));
  expect(await screen.findByText('This is the newest version.')).toBeTruthy();

  invoke.mockResolvedValueOnce('1.1.0');
  fireEvent.click(screen.getByRole('button', { name: 'Look for updates' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Install 1.1.0 and restart' }));
  expect(invoke).toHaveBeenLastCalledWith('install_update');
});
