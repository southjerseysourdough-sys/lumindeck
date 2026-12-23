import { useEffect, useMemo } from 'react';
import { Nudger } from '@/lib/performance/nudger';
import { strokeSeconds } from '@/lib/performance/scratch';
import { usePerformanceStore } from '@/stores/performance';
import { usePlatterStore } from '@/stores/platter';
import { useLockedDrag } from './use-locked-drag';

/** Turning the platter without stopping it: the rim in vinyl mode, all of it in CDJ mode. */
export function useNudgeGesture(deck: number, enabled: boolean) {
  const code = `Platter${String(deck)}`;
  const hand = useMemo(() => new Nudger(deck, code), [deck, code]);

  const { onPointerDownCapture, end } = useLockedDrag(enabled, {
    onStart: () => {
      usePerformanceStore.getState().setFocus(deck);
      hand.start();
    },
    onMove: (counts, grip) => {
      hand.move(strokeSeconds(counts, usePlatterStore.getState(), grip));
    },
    onEnd: () => {
      hand.end();
    },
  });

  // Esc and window blur let go of everything through the store.
  useEffect(
    () =>
      usePerformanceStore.subscribe((state, before) => {
        const holds = (s: typeof state) => s.heldBends.some((b) => b.code === code);
        if (holds(before) && !holds(state)) end();
      }),
    [code, end],
  );
  return { onPointerDownCapture };
}
