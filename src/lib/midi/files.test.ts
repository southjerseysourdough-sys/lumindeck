import { open, save } from '@tauri-apps/plugin-dialog';
import { toast } from 'sonner';
import { afterEach, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import { useMidiStore } from '@/stores/midi';
import { exportMapping, importMapping } from './files';
import type { Mapping } from './mapping';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock('@/lib/engine/client', () => ({
  engine: { saveMapping: vi.fn(() => Promise.resolve(null)), readMapping: vi.fn() },
  errorMessage: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));

const mapping: Mapping = { 'control:1:7': { type: 'level', id: 'fader', deck: 1 } };
const now = () => useMidiStore.getState().mappings.Pad;

afterEach(() => {
  vi.clearAllMocks();
  useMidiStore.setState({ mappings: {} });
});

it('brings a mapping to another controller, and takes it back', async () => {
  useMidiStore.setState({ mappings: { 'A/B: Pad': mapping } });
  vi.mocked(save).mockResolvedValue('C:/x.lumindeck-midi');
  await exportMapping('A/B: Pad');
  expect(vi.mocked(save).mock.calls[0]?.[0]?.defaultPath).toBe('A B  Pad.lumindeck-midi');
  const content = vi.mocked(engine.saveMapping).mock.calls[0]?.[1];

  vi.mocked(open).mockResolvedValue('C:/x.lumindeck-midi');
  vi.mocked(engine.readMapping).mockResolvedValue(content);
  await importMapping('Pad');
  expect(now()).toEqual(mapping);
  const undo = vi.mocked(toast).mock.calls.at(-1)?.[1]?.action as unknown as {
    onClick: () => void;
  };
  undo.onClick();
  expect(now()).toEqual({});
});

it('changes nothing for a wrong file or a closed window', async () => {
  useMidiStore.setState({ mappings: { Pad: mapping } });
  vi.mocked(open).mockResolvedValueOnce(null);
  await importMapping('Pad');
  expect(engine.readMapping).not.toHaveBeenCalled();
  vi.mocked(open).mockResolvedValue('C:/x.lumindeck-midi');
  for (const content of [null, 7, { version: 1 }, { version: 2, mapping }, { mapping: { a: 1 } }]) {
    vi.mocked(engine.readMapping).mockResolvedValueOnce(content);
    await importMapping('Pad');
  }
  expect(toast.error).toHaveBeenCalledTimes(5);
  expect(now()).toEqual(mapping);
});
