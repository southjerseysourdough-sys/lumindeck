import { toast } from 'sonner';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import {
  addToCrate,
  loadCrates,
  moveInCrate,
  newCrate,
  PREPARE,
  removeCrate,
  removeFromCrate,
  renameCrate,
  togglePrepare,
  useCratesStore,
} from '@/stores/crates';
import { useLibraryStore } from '@/stores/library';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/lib/engine/client', () => ({
  engine: {
    crates: vi.fn(),
    addCrate: vi.fn(() => Promise.resolve(9)),
    renameCrate: vi.fn(() => Promise.resolve(null)),
    removeCrate: vi.fn(() => Promise.resolve(null)),
    fillCrate: vi.fn(() => Promise.resolve(null)),
  },
  errorMessage: String,
}));

const start = [
  { id: PREPARE, name: '', paths: [] },
  { id: 3, name: 'Friday', paths: ['a', 'b', 'c'] },
];
const paths = (id = 3) =>
  useCratesStore
    .getState()
    .crates.find((c) => c.id === id)
    ?.paths.join('');
const undo = () => {
  const options = vi.mocked(toast).mock.calls.at(-1)?.[1];
  (options?.action as unknown as { onClick: () => void }).onClick();
};

beforeEach(() => {
  useCratesStore.setState({ crates: start });
  useLibraryStore.setState({ source: 'all' });
});
afterEach(() => {
  vi.clearAllMocks();
});

it('adds once, takes out with an undo, and moves', async () => {
  addToCrate(3, 'd');
  addToCrate(3, 'd');
  expect(paths()).toBe('abcd');
  removeFromCrate(3, 'b');
  expect(paths()).toBe('acd');
  undo();
  expect(paths()).toBe('abcd');
  moveInCrate(3, 'a', 'c', true);
  expect(paths()).toBe('bcad');
  moveInCrate(3, 'd', 'b', false);
  expect(paths()).toBe('dbca');
  moveInCrate(3, 'd', 'b', false);
  moveInCrate(3, 'd', 'x', false);
  await vi.waitFor(() => {
    // The two that changed nothing were not saved.
    expect(vi.mocked(engine.fillCrate).mock.calls.map(([, p]) => p.join(''))).toEqual([
      'abcd',
      'acd',
      'abcd',
      'bcad',
      'dbca',
    ]);
  });
  togglePrepare('a');
  expect(paths(PREPARE)).toBe('a');
  togglePrepare('a');
  expect(paths(PREPARE)).toBe('');
});

it('makes, renames and deletes crates, but not the one that is always there', async () => {
  expect(await newCrate('Slow', ['a'])).toBe(9);
  expect(paths(9)).toBe('a');
  renameCrate(9, '  ');
  renameCrate(9, ' Late ');
  expect(useCratesStore.getState().crates.at(-1)?.name).toBe('Late');
  removeCrate(PREPARE);
  useLibraryStore.getState().show(3);
  removeCrate(3);
  expect(useCratesStore.getState().crates.map((c) => c.id)).toEqual([PREPARE, 9]);
  expect(useLibraryStore.getState().source).toBe('all');
  vi.mocked(engine.addCrate).mockResolvedValueOnce(10);
  undo();
  await vi.waitFor(() => {
    expect(paths(10)).toBe('abc');
  });
});

it('shows what there really is when saving fails', async () => {
  vi.mocked(engine.fillCrate).mockRejectedValueOnce('disk full');
  vi.mocked(engine.crates).mockResolvedValueOnce(start);
  addToCrate(3, 'd');
  await vi.waitFor(() => {
    expect(toast.error).toHaveBeenCalled();
    expect(paths()).toBe('abc');
  });
});

it('keeps a change that is made while the crates are read', async () => {
  let saved = ['a'];
  vi.mocked(engine.fillCrate).mockImplementation((_, paths) => {
    saved = paths;
    return Promise.resolve(null);
  });
  vi.mocked(engine.crates).mockImplementationOnce(() => {
    const old = [{ id: PREPARE, name: '', paths: saved }];
    addToCrate(PREPARE, 'b');
    return Promise.resolve(old);
  });
  vi.mocked(engine.crates).mockImplementation(() =>
    Promise.resolve([{ id: PREPARE, name: '', paths: saved }]),
  );
  useCratesStore.setState({ crates: [{ id: PREPARE, name: '', paths: saved }] });
  await loadCrates();
  expect(useCratesStore.getState().crates[0]?.paths).toEqual(['a', 'b']);
});
