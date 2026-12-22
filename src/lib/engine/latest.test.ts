import { expect, it, vi } from 'vitest';
import { latestSender } from './latest';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

it('keeps one send in flight and skips to the newest value', async () => {
  const send = vi.fn<(value: number) => Promise<void>>(() => Promise.resolve());
  const push = latestSender<number>(0, send, vi.fn());
  push(1);
  push(2);
  push(3);
  await settle();
  expect(send.mock.calls).toEqual([[1], [3]]);
});

it('reports the last accepted value when the engine refuses one', async () => {
  const refused = vi.fn();
  const send = vi.fn((value: number) =>
    value < 0 ? Promise.reject(new Error('no')) : Promise.resolve(),
  );
  const push = latestSender<number>(0, send, refused);
  push(5);
  await settle();
  push(-1);
  await settle();
  expect(refused).toHaveBeenCalledExactlyOnceWith(5, expect.any(Error));
  push(6);
  await settle();
  expect(send).toHaveBeenLastCalledWith(6);
});
