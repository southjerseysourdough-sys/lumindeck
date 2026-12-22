import { toast } from 'sonner';
import { create } from 'zustand';
import { engine, errorMessage } from '@/lib/engine/client';
import type { Crate } from '@/lib/engine/types';
import { useLibraryStore } from '@/stores/library';

/** The crate for the tracks to play next, which is always there. */
export const PREPARE = 0;

export const crateName = ({ id, name }: Pick<Crate, 'id' | 'name'>) =>
  id === PREPARE ? 'Prepare' : name;

/** Every crate, {@link PREPARE} first. Empty until they have been read. */
export const useCratesStore = create<{ crates: Crate[] }>()(() => ({ crates: [] }));

const find = (id: number) => useCratesStore.getState().crates.find((crate) => crate.id === id);

const update = (id: number, change: Partial<Crate>) => {
  useCratesStore.setState((s) => ({
    crates: s.crates.map((crate) => (crate.id === id ? { ...crate, ...change } : crate)),
  }));
};

async function read(): Promise<void> {
  try {
    useCratesStore.setState({ crates: await engine.crates() });
  } catch (error) {
    toast.error('Could not read the crates', { description: errorMessage(error) });
  }
}

/** Changes are saved one after the other, so the last one always wins. */
let saving: Promise<unknown> = Promise.resolve();

function save(what: () => Promise<unknown>): void {
  saving = saving.then(what).catch(async (error: unknown) => {
    toast.error('Could not save the crate', { description: errorMessage(error) });
    // Shows what there really is.
    await read();
  });
}

/** Reads the crates, once every change so far is saved. */
export async function loadCrates(): Promise<void> {
  let before;
  do {
    before = saving;
    await before;
    await read();
    // A change made meanwhile is not in what was read.
  } while (before !== saving);
}

function fill(id: number, paths: string[]): void {
  update(id, { paths });
  save(() => engine.fillCrate(id, paths));
}

/** Adds a track at the end of a crate. */
export function addToCrate(id: number, path: string): void {
  const crate = find(id);
  if (!crate) return;
  if (crate.paths.includes(path)) toast(`Already in ${crateName(crate)}`, { id: 'crate' });
  else {
    fill(id, [...crate.paths, path]);
    toast(`Added to ${crateName(crate)}`, { id: 'crate' });
  }
}

/** Takes a track out without a word, if it is in there. */
export function takeOut(id: number, path: string): void {
  const paths = find(id)?.paths;
  if (paths?.includes(path))
    fill(
      id,
      paths.filter((p) => p !== path),
    );
}

export function removeFromCrate(id: number, path: string): void {
  const crate = find(id);
  const at = crate?.paths.indexOf(path) ?? -1;
  if (!crate || at < 0) return;
  fill(id, crate.paths.toSpliced(at, 1));
  toast(`Removed from ${crateName(crate)}`, {
    id: 'crate',
    action: {
      label: 'Undo',
      onClick: () => {
        const paths = find(id)?.paths;
        if (paths && !paths.includes(path)) fill(id, paths.toSpliced(at, 0, path));
      },
    },
  });
}

/** Puts a track among those to play next, or takes it out. */
export function togglePrepare(path: string): void {
  if (find(PREPARE)?.paths.includes(path)) removeFromCrate(PREPARE, path);
  else addToCrate(PREPARE, path);
}

/** Moves a track right before or after another one in the same crate. */
export function moveInCrate(id: number, path: string, to: string, after: boolean): void {
  const paths = find(id)?.paths;
  if (path === to || !paths?.includes(path) || !paths.includes(to)) return;
  const others = paths.filter((p) => p !== path);
  const next = others.toSpliced(others.indexOf(to) + (after ? 1 : 0), 0, path);
  if (next.some((p, i) => p !== paths[i])) fill(id, next);
}

/** Makes a crate, with some tracks in it if there are any. `null` if that failed. */
export async function newCrate(name: string, paths: string[] = []): Promise<number | null> {
  try {
    const id = await engine.addCrate(name);
    useCratesStore.setState((s) => ({ crates: [...s.crates, { id, name, paths: [] }] }));
    if (paths.length > 0) fill(id, paths);
    return id;
  } catch (error) {
    toast.error('Could not make the crate', { description: errorMessage(error) });
    return null;
  }
}

export function renameCrate(id: number, name: string): void {
  const trimmed = name.trim();
  if (trimmed === '' || trimmed === find(id)?.name) return;
  update(id, { name: trimmed });
  save(() => engine.renameCrate(id, trimmed));
}

/** Deletes a crate, not the tracks in it. */
export function removeCrate(id: number): void {
  const crate = find(id);
  if (!crate || id === PREPARE) return;
  useCratesStore.setState((s) => ({ crates: s.crates.filter((c) => c.id !== id) }));
  const { source, show } = useLibraryStore.getState();
  if (source === id) show('all');
  save(() => engine.removeCrate(id));
  toast(`Crate ${crate.name} deleted`, {
    action: {
      label: 'Undo',
      onClick: () => {
        void newCrate(crate.name, crate.paths);
      },
    },
  });
}
