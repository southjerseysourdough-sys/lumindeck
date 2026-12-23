import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useEngineStore } from '@/stores/engine';
import { useLibraryStore } from '@/stores/library';
import { useSettingsStore } from '@/stores/settings';
import { startWelcome, useWelcomeStore } from '@/stores/welcome';
import { outputState } from '@/test/output';
import { Welcome } from './welcome';

const { invoke } = vi.hoisted(() => ({
  invoke: vi.fn<(command: string, args?: unknown) => Promise<unknown>>(),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke, Channel: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(() => Promise.resolve(null)) }));

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  invoke.mockImplementation((command) =>
    Promise.resolve(
      command === 'list_output_devices'
        ? [{ id: 'booth', name: 'Booth', isDefault: false, exclusive: null }]
        : {
            output: { ...outputState, config: { ...outputState.config, device: 'booth' } },
            tracks: [],
            refusal: null,
          },
    ),
  );
  useEngineStore.setState({
    appInfo: {
      name: 'Lumindeck',
      version: '0.1.0',
      output: outputState,
      deckCount: 2,
      libraryError: null,
      updates: false,
    },
  });
  useWelcomeStore.setState({ seen: false, open: false });
  useLibraryStore.setState({ tracks: null, folders: [] });
});
afterEach(() => {
  cleanup();
  useEngineStore.setState({ appInfo: null });
  useLibraryStore.setState({ tracks: null, folders: [] });
  useSettingsStore.getState().close();
});

it('comes by itself once, and only without music', () => {
  const isOpen = () => useWelcomeStore.getState().open;
  let stop = startWelcome();
  expect(isOpen()).toBe(false);
  useLibraryStore.setState({ tracks: [], folders: [{ path: 'C:/music', found: true }] });
  expect(isOpen()).toBe(false);
  stop();

  useLibraryStore.setState({ tracks: null, folders: [] });
  stop = startWelcome();
  useLibraryStore.setState({ tracks: [] });
  expect(isOpen()).toBe(true);
  stop();

  useWelcomeStore.getState().close();
  stop = startWelcome();
  expect(isOpen()).toBe(false);
  stop();
});

it('sets the output, then goes on to the music and the keys', async () => {
  useWelcomeStore.getState().show();
  render(<Welcome />);
  fireEvent.click(await screen.findByRole('radio', { name: 'Booth' }));
  await vi.waitFor(() => {
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Booth' }).checked).toBe(true);
  });
  click('Next');
  expect(document.activeElement).toBe(screen.getByText('Where is your music?'));
  act(() => {
    useLibraryStore.setState({ tracks: [], folders: [{ path: 'C:/music', found: true }] });
  });
  expect(screen.getByRole('status').textContent).toBe('0 tracks');
  click('Next');
  expect(screen.getByText('Play or pause')).toBeTruthy();
  click('All keys');
  expect(useWelcomeStore.getState()).toMatchObject({ open: false, seen: true });
  expect(useSettingsStore.getState()).toMatchObject({ open: true, page: 'keys' });
});
