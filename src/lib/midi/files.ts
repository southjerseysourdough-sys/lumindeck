import { open, save } from '@tauri-apps/plugin-dialog';
import { toast } from 'sonner';
import { engine, errorMessage } from '@/lib/engine/client';
import { deviceMapping, useMidiStore } from '@/stores/midi';
import { readMapping, type Mapping } from './mapping';

const ENDING = 'lumindeck-midi';
const FILTERS = [{ name: 'MIDI mapping', extensions: [ENDING] }];
const VERSION = 1;

/** Saves what the controls of a controller do, where the user wants it. */
export async function exportMapping(device: string): Promise<void> {
  const mapping = deviceMapping(useMidiStore.getState(), device);
  try {
    // Windows does not take these in the name of a file.
    const name = device.replace(/[<>:"/\\|?*]/g, ' ').trim();
    const path = await save({ defaultPath: `${name}.${ENDING}`, filters: FILTERS });
    if (path === null) return;
    await engine.saveMapping(path, { version: VERSION, device, mapping });
    toast('Mapping saved');
  } catch (error) {
    toast.error('Could not save the mapping', { description: errorMessage(error) });
  }
}

/** Reads the content of a mapping file, or says why not. */
export function parseMapping(content: unknown): Mapping {
  const { version, mapping } = (content ?? {}) as { version?: unknown; mapping?: unknown };
  if (typeof version === 'number' && version > VERSION) {
    throw new Error('It comes from a newer version of this app');
  }
  const known = readMapping(mapping);
  if (Object.keys(known).length === 0) throw new Error('There is nothing in it for this app');
  return known;
}

/** Puts another mapping in place of the one a controller has. It can be taken back. */
export function replaceMapping(device: string, mapping: Mapping): void {
  const { change } = useMidiStore.getState();
  const before = deviceMapping(useMidiStore.getState(), device);
  change(device, () => mapping);
  toast(`${String(Object.keys(mapping).length)} controls set`, {
    action: {
      label: 'Undo',
      onClick: () => {
        change(device, () => before);
      },
    },
  });
}

/** Puts a mapping from a file in place of the one a controller has. */
export async function importMapping(device: string): Promise<void> {
  try {
    const path = await open({ multiple: false, filters: FILTERS });
    if (path === null) return;
    replaceMapping(device, parseMapping(await engine.readMapping(path)));
  } catch (error) {
    toast.error('Could not read the mapping', { description: errorMessage(error) });
  }
}
