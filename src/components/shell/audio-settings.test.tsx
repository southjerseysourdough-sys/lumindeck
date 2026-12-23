import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppInfo, LoadedTrack, OutputChange, OutputDevice } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';
import { useRecordingStore } from '@/stores/recording';
import { useTracksStore } from '@/stores/tracks';
import { outputState } from '@/test/output';
import { AudioSettings } from './audio-settings';
import { OutputAlert } from './output-alert';

const devices: OutputDevice[] = [
  {
    id: 'speakers',
    name: 'Speakers',
    isDefault: true,
    exclusive: { sampleRate: 48_000, minBufferMs: 3 },
  },
  { id: 'bluetooth', name: 'Bluetooth', isDefault: false, exclusive: null },
];
const { invoke } = vi.hoisted(() => ({
  invoke: vi.fn<(command: string, args?: unknown) => Promise<unknown>>(),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke, Channel: vi.fn() }));

const appInfo: AppInfo = {
  name: 'Lumindeck',
  version: '0.1.0',
  output: outputState,
  deckCount: 2,
  libraryError: null,
};
const track: LoadedTrack = {
  deck: 0,
  trackId: 9,
  sampleRate: 48_000,
  info: {
    path: 'a.wav',
    title: 'A',
    artist: null,
    sourceSampleRate: 44_100,
    sourceChannels: 2,
    durationSeconds: 10,
  },
};

function answer(change: OutputChange) {
  invoke.mockImplementation((command) =>
    Promise.resolve(command === 'list_output_devices' ? devices : change),
  );
}

async function openSettings() {
  render(<AudioSettings open onOpenChange={vi.fn()} />);
  await screen.findByLabelText(/Bluetooth/);
}

function radio(name: RegExp): HTMLInputElement {
  return screen.getByRole('radio', { name });
}

beforeEach(() => {
  useEngineStore.setState({ appInfo, stats: null });
  useTracksStore.setState({ decks: { 0: { track: { ...track, trackId: 4 }, pending: false } } });
});

afterEach(() => {
  cleanup();
  invoke.mockReset();
  useEngineStore.setState({ appInfo: null, stats: null });
  useTracksStore.setState({ decks: {} });
});

it('saves recordings in the chosen format, without touching the output', async () => {
  answer({ output: outputState, tracks: [], refusal: null });
  await openSettings();
  expect(radio(/^WAV/).checked).toBe(true);
  fireEvent.click(radio(/^FLAC/));
  expect(useRecordingStore.getState().format).toBe('flac');
  expect(screen.getByRole('button', { name: 'Apply' })).toHaveProperty('disabled', true);
  useRecordingStore.setState({ format: 'wav' });
});

describe('AudioSettings', () => {
  it('applies exclusive mode and adopts the tracks the engine reloaded', async () => {
    const config = { device: null, mode: 'exclusive', bufferMs: 3 } as const;
    answer({ output: { ...outputState, config }, tracks: [track], refusal: null });
    await openSettings();
    const apply = screen.getByRole<HTMLButtonElement>('button', { name: 'Apply' });
    expect(apply.disabled).toBe(true);

    fireEvent.click(radio(/Exclusive/));
    // The device cannot do 2 ms, so it is not offered.
    expect(screen.queryByRole('radio', { name: '2 ms' })).toBeNull();
    fireEvent.click(radio(/3 ms/));
    await act(async () => {
      fireEvent.click(apply);
      await Promise.resolve();
    });

    expect(invoke).toHaveBeenCalledWith('set_output', { config });
    expect(useEngineStore.getState().appInfo?.output.config).toEqual(config);
    expect(useTracksStore.getState().decks[0]?.track?.trackId).toBe(9);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('explains a refusal and keeps the draft', async () => {
    answer({ output: outputState, tracks: [track], refusal: 'another app has the device' });
    await openSettings();
    fireEvent.click(radio(/Exclusive/));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect((await screen.findByRole('alert')).textContent).toContain('another app has the device');
    expect(radio(/Exclusive/).checked).toBe(true);
    expect(useEngineStore.getState().appInfo?.output.config.mode).toBe('shared');
  });

  it('lets the user follow a Windows default that moved', async () => {
    answer({ output: outputState, tracks: [], refusal: null });
    const info = outputState.info && { ...outputState.info, device: 'Old speakers' };
    useEngineStore.setState({ appInfo: { ...appInfo, output: { ...outputState, info } } });
    await openSettings();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Apply' }).disabled).toBe(false);
  });

  it('does not offer exclusive mode on a device without it', async () => {
    answer({ output: outputState, tracks: [], refusal: null });
    await openSettings();
    fireEvent.click(radio(/Exclusive/));
    fireEvent.click(radio(/Bluetooth/));
    expect(radio(/Exclusive/).disabled).toBe(true);
    expect(radio(/Shared/).checked).toBe(true);
  });
});

describe('OutputAlert', () => {
  it('stays away while audio runs and offers a restart when it cannot', async () => {
    const { rerender } = render(<OutputAlert onOpenSettings={vi.fn()} />);
    expect(screen.queryByRole('alert')).toBeNull();

    answer({ output: outputState, tracks: [], refusal: null });
    act(() => {
      useEngineStore.setState({
        appInfo: { ...appInfo, output: { ...outputState, info: null, error: 'no device' } },
      });
    });
    rerender(<OutputAlert onOpenSettings={vi.fn()} />);
    expect(screen.getByRole('alert').textContent).toContain('no device');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Restart audio' }));
      await Promise.resolve();
    });
    expect(invoke).toHaveBeenCalledWith('set_output', { config: outputState.config });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
