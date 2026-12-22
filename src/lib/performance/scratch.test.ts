import { describe, expect, it, vi } from 'vitest';
import { ScratchLink, strokeSeconds } from './scratch';

describe('strokeSeconds', () => {
  it('goes forward when the mouse moves away or to the right, whichever way is chosen', () => {
    const feel = { axis: 'vertical', degrees: 45 } as const;
    expect(strokeSeconds({ x: 30, y: -100 }, feel)).toBeCloseTo(0.225);
    expect(strokeSeconds({ x: 30, y: 100 }, { ...feel, degrees: 90 })).toBeCloseTo(-0.45);
    expect(strokeSeconds({ x: 100, y: 70 }, { ...feel, axis: 'horizontal' })).toBeCloseTo(0.225);
  });
});

describe('ScratchLink', () => {
  it('keeps order, merges movement while busy and releases last', async () => {
    const calls: string[] = [];
    let finishGrab: () => void = () => undefined;
    const transport = {
      grab: vi.fn(
        () =>
          new Promise<null>((resolve) => {
            calls.push('grab');
            finishGrab = () => {
              resolve(null);
            };
          }),
      ),
      move: vi.fn((seconds: number) => {
        calls.push(`move ${seconds.toFixed(2)}`);
        return Promise.resolve(null);
      }),
      release: vi.fn(() => {
        calls.push('release');
        return Promise.resolve(null);
      }),
    };
    const link = new ScratchLink(transport);
    link.grab();
    link.move(0.1);
    link.move(-0.05);
    link.move(0.2);
    link.release();
    expect(calls).toEqual(['grab']);
    finishGrab();
    await vi.waitFor(() => {
      expect(calls).toEqual(['grab', 'move 0.25', 'release']);
    });
  });

  it('reports failures and carries on', async () => {
    const onError = vi.fn();
    const transport = {
      grab: () => Promise.reject(new Error('gone')),
      move: vi.fn(() => Promise.resolve(null)),
      release: vi.fn(() => Promise.resolve(null)),
    };
    const link = new ScratchLink(transport, onError);
    link.grab();
    link.move(0.1);
    link.release();
    await vi.waitFor(() => {
      expect(transport.release).toHaveBeenCalled();
    });
    expect(onError).toHaveBeenCalledOnce();
    expect(transport.move).toHaveBeenCalledWith(0.1);
  });
});
