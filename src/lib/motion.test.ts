import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pulse, rise, slideIn } from './motion';

let element: HTMLElement;

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  element = document.createElement('div');
  document.body.append(element);
});
afterEach(() => {
  element.remove();
  vi.unstubAllGlobals();
});

// React can hand the same element to a ref twice. It once stayed invisible after that.
it.each([
  ['rise', rise],
  ['slideIn', slideIn],
  ['pulse', pulse],
])('%s leaves nothing behind, also when it starts twice', async (_, move) => {
  move(element);
  expect(element.style.cssText).not.toBe('');
  move(element);
  await vi.waitFor(
    () => {
      expect(element.style.cssText).toBe('');
    },
    { timeout: 3000 },
  );
});

it('does nothing when no movement is wanted', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  rise(element);
  pulse(element);
  expect(element.style.cssText).toBe('');
});
