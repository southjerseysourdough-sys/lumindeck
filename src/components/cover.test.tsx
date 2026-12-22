import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { Cover } from './cover';

afterEach(cleanup);

it('shows the cover of a file, or a note if there is none', () => {
  const { container, rerender } = render(<Cover path={'C:\\Music\\50% & é #1.mp3'} />);
  const image = () => container.querySelector('img');
  expect(image()?.src).toBe(
    'http://cover.localhost/C%3A%5CMusic%5C50%25%20%26%20%C3%A9%20%231.mp3',
  );
  fireEvent.error(image() ?? container);
  expect(image()).toBeNull();
  expect(container.querySelector('svg')).not.toBeNull();
  rerender(<Cover path="b.mp3" />);
  expect(image()?.src).toBe('http://cover.localhost/b.mp3');
});
