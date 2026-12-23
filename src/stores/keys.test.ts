import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_BINDINGS, keyName, resolveKey } from '@/lib/performance/keymap';
import { useKeysStore } from './keys';

afterEach(() => {
  useKeysStore.getState().reset();
  localStorage.clear();
});

const restore = async (bindings: unknown, version = 1) => {
  localStorage.setItem('keys', JSON.stringify({ state: { bindings }, version }));
  await useKeysStore.persist.rehydrate();
  return useKeysStore.getState().bindings;
};

it('has one command for each key', () => {
  const codes = Object.values(DEFAULT_BINDINGS).flat();
  expect(new Set(codes).size).toBe(codes.length);
});

it('keeps changed keys, and a new command does not take one of them', async () => {
  useKeysStore.getState().bind('loop', 'Slash', 'KeyQ');
  const saved = JSON.parse(localStorage.getItem('keys') ?? '') as {
    state: { bindings: Record<string, string[]> };
  };
  // As if it was saved before there was an overview.
  delete saved.state.bindings.help;
  const bindings = await restore(saved.state.bindings);
  expect(bindings.loop).toEqual(['Slash']);
  expect(bindings.help).toEqual([]);
  expect(resolveKey('Slash', false, bindings)).toEqual({ type: 'loop', otherDeck: false });
  expect(resolveKey('KeyQ', false, bindings)).toBeNull();
});

it('frees the arrows for scratching in keys that 1.0.1 saved, unless they were changed', async () => {
  const old: Record<string, readonly string[]> = {
    ...DEFAULT_BINDINGS,
    jumpBack: ['ArrowLeft'],
    jumpAhead: ['ArrowRight'],
    faderUp: ['ArrowUp'],
    faderDown: ['ArrowDown'],
  };
  delete old.scratchForward;
  delete old.scratchBack;
  expect(await restore(old, 0)).toEqual(DEFAULT_BINDINGS);

  const own = await restore({ ...old, loop: ['Quote'], jumpBack: ['ArrowLeft', 'KeyU'] }, 0);
  expect(own.loop).toEqual(['Quote']);
  expect(own.jumpAhead).toEqual([]);
  expect(own.jumpBack).toEqual(['ArrowLeft', 'KeyU']);
  expect(own.scratchBack).toEqual(['ArrowDown', 'Numpad4', 'Numpad2']);
  expect(await restore(null, 0)).toEqual(DEFAULT_BINDINGS);
});

it('starts with its own keys when the saved ones make no sense', async () => {
  for (const wrong of [null, 7, { loop: 'KeyQ', cut: [3, 'Escape'] }]) {
    const bindings = await restore(wrong);
    expect(bindings.loop).toEqual(['KeyQ']);
    expect(Object.values(bindings).flat()).not.toContain('Escape');
  }
});

it('names the keys by the layout of the keyboard', () => {
  vi.stubGlobal('navigator', {});
  const german = new Map([
    ['KeyZ', 'y'],
    ['Minus', 'ß'],
  ]);
  expect(keyName('KeyZ', german)).toBe('Y');
  expect(keyName('Minus', german)).toBe('ß');
  expect(keyName('KeyZ')).toBe('Z');
  expect(keyName('Numpad4')).toBe('Num 4');
  vi.unstubAllGlobals();
});
