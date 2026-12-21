import { describe, expect, it, vi } from 'vitest';
import { countsToSeconds, ScratchLink } from './scratch';

describe('countsToSeconds', () => {
  it('pushing the mouse away scratches forward, 100 counts is a quarter of a half turn', () => {
    expect(countsToSeconds(-100)).toBeCloseTo(0.225);
    expect(countsToSeconds(100)).toBeCloseTo(-0.225);
    expect(countsToSeconds(-100, 90)).toBeCloseTo(0.45);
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
