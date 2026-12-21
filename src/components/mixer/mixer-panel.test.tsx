import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import { useEngineStore } from '@/stores/engine';
import { MixerPanel } from './mixer-panel';

vi.mock('@/lib/engine/client', () => ({
  engine: { setMixer: vi.fn() },
  errorMessage: String,
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  useEngineStore.setState({ mixer: null });
});

it('keeps the crossfader responsive and sends the latest stop after IPC catches up', async () => {
  useEngineStore.setState({
    mixer: {
      crossfader: 0,
      curve: 'blend',
      masterDb: 0,
      masterPeak: 0,
      channels: (['a', 'b'] as const).map((side) => ({ side, trimDb: 0, fader: 1, peak: 0 })),
    },
  });
  let completeFirst: (() => void) | undefined;
  const first = new Promise<null>((resolve) => {
    completeFirst = () => {
      resolve(null);
    };
  });
  const send = vi.mocked(engine.setMixer);
  send.mockReturnValueOnce(first).mockResolvedValue(null);

  render(<MixerPanel />);
  const slider = screen.getByRole('slider', { name: 'Crossfader' });
  fireEvent.keyDown(slider, { key: 'Home' });
  fireEvent.keyDown(slider, { key: 'ArrowRight' });
  fireEvent.keyDown(slider, { key: 'End' });

  expect(slider.getAttribute('aria-valuetext')).toBe('B 100%');
  expect(send.mock.calls).toEqual([[{ type: 'crossfader', position: -1 }]]);
  completeFirst?.();
  await waitFor(() => {
    expect(send.mock.calls).toEqual([
      [{ type: 'crossfader', position: -1 }],
      [{ type: 'crossfader', position: 1 }],
    ]);
  });
});
