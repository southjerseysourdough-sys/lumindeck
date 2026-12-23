import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ErrorScreen } from './error-screen';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('says what happened and brings the screen back', () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  let broken = true;
  const Screen = () => {
    if (broken) throw new Error('no such deck');
    return <p>Decks</p>;
  };
  render(
    <ErrorScreen>
      <Screen />
    </ErrorScreen>,
  );
  expect(screen.getByRole('alert').textContent).toContain('no such deck');
  broken = false;
  fireEvent.click(screen.getByRole('button', { name: 'Bring the screen back' }));
  expect(screen.getByText('Decks')).toBeTruthy();
});
