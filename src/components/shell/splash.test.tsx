import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Splash } from './splash';

const allow = (matches: boolean) => {
  vi.stubGlobal('matchMedia', () => ({ matches }));
};
const splash = () => screen.queryByTestId('splash');

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('waits for the engine, then makes way', async () => {
  allow(true);
  const { rerender } = render(<Splash name="Lumindeck" ready={false} />);
  await new Promise((done) => setTimeout(done, 1300));
  expect(splash()).not.toBeNull();
  rerender(<Splash name="Lumindeck" ready />);
  // Room for a busy computer, but less than the time after which it goes in any case.
  await waitFor(
    () => {
      expect(splash()).toBeNull();
    },
    { timeout: 2500 },
  );
});

it('ends at once with a key', async () => {
  allow(true);
  render(<Splash name="Lumindeck" ready={false} />);
  fireEvent.keyDown(window, { key: 'a' });
  await waitFor(
    () => {
      expect(splash()).toBeNull();
    },
    { timeout: 700 },
  );
});

it('stays away when no movement is wanted', () => {
  allow(false);
  render(<Splash name="Lumindeck" ready={false} />);
  expect(splash()).toBeNull();
});
