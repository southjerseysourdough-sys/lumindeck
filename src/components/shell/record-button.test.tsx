import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import contract from '@/lib/ipc-contract.json';
import { engine } from '@/lib/engine/client';
import { useEngineStore } from '@/stores/engine';
import { startRecordingNews } from '@/stores/recording';
import { RecordButton } from './record-button';

const heard = vi.hoisted(() => ({ tell: null as ((event: { payload: unknown }) => void) | null }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((_: string, tell: (event: { payload: unknown }) => void) => {
    heard.tell = tell;
    return Promise.resolve(() => undefined);
  }),
}));
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));
vi.mock('@/lib/engine/client', () => ({
  engine: {
    startRecording: vi.fn(() => Promise.resolve(null)),
    stopRecording: vi.fn(() => Promise.resolve(null)),
    showRecording: vi.fn(() => Promise.resolve(null)),
  },
  errorMessage: String,
}));

beforeEach(() => {
  useEngineStore.setState({ recording: null });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('starts a recording named after the moment, shows how long it is and ends it', async () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 22, 9, 5, 7), toFake: ['Date'] });
  render(<RecordButton />);
  fireEvent.click(screen.getByRole('button', { name: 'Record' }));
  expect(engine.startRecording).toHaveBeenCalledWith('Mix 2026-12-22 09.05.07', 'wav');
  await waitFor(() => {
    expect(screen.getByRole('button')).toHaveProperty('disabled', false);
  });
  act(() => {
    useEngineStore.setState({ recording: { seconds: 61.9, missed: 0 } });
  });
  const stop = screen.getByRole('button', { name: 'Stop recording' });
  expect(stop.textContent).toBe('1:01');
  fireEvent.click(stop);
  // A second click while it ends does not start another one.
  fireEvent.click(stop);
  expect(engine.stopRecording).toHaveBeenCalledTimes(1);
  expect(engine.startRecording).toHaveBeenCalledTimes(1);
  await act(() => Promise.resolve());
});

it('tells how a recording went', async () => {
  vi.mocked(engine.startRecording).mockRejectedValueOnce('No room');
  render(<RecordButton />);
  fireEvent.click(screen.getByRole('button'));
  await waitFor(() => {
    expect(toast.error).toHaveBeenCalledWith('Could not start the recording', {
      description: 'No room',
    });
  });

  const stop = startRecordingNews();
  const ended = { path: 'C:\\Music\\mix.wav', files: 1, seconds: 61.5, missed: 0, error: null };
  heard.tell?.({ payload: ended });
  const [title, options] = vi.mocked(toast.success).mock.calls[0] ?? [];
  expect([title, options?.description]).toEqual(['Recording saved', '1:02, mix.wav']);
  (options?.action as unknown as { onClick: () => void }).onClick();
  expect(engine.showRecording).toHaveBeenCalledWith('C:\\Music\\mix.wav');
  heard.tell?.({ payload: { ...ended, missed: 0.5 } });
  expect(toast.warning).toHaveBeenCalledWith('Recording saved with gaps', expect.anything());
  heard.tell?.({ payload: contract.recorded });
  const last = vi.mocked(toast.error).mock.calls.at(-1);
  expect(last?.[0]).toBe('The recording has stopped');
  expect(last?.[1]?.description).toContain('The disk is full');
  stop();
});
