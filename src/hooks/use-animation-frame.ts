import { useEffect, useRef } from 'react';

/** Calls `callback(nowMs)` on every animation frame while mounted. */
export function useAnimationFrame(callback: (nowMs: number) => void): void {
  const ref = useRef(callback);
  useEffect(() => {
    ref.current = callback;
  });
  useEffect(() => {
    let id = 0;
    const loop = (now: number) => {
      ref.current(now);
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(id);
    };
  }, []);
}
