import { useEffect, useMemo } from 'react';
import { toast } from 'sonner';
import { engine, errorMessage } from '@/lib/engine/client';
import { ScratchLink, strokeSeconds } from '@/lib/performance/scratch';
import { usePerformanceStore } from '@/stores/performance';
import { usePlatterStore } from '@/stores/platter';
import { useLockedDrag } from './use-locked-drag';

/**
 * Grab-and-pull scratching (docs/performance-ui.md section 2). Press the left button on the record:
 * it stops under the hand and follows the mouse until it is let go.
 */
export function useScratchGesture(deck: number, enabled: boolean) {
  const link = useMemo(
    () =>
      new ScratchLink(
        {
          grab: () => engine.scratchGrab(deck),
          move: (seconds) => engine.scratchMove(deck, seconds),
          release: () => engine.scratchRelease(deck),
        },
        (error) => {
          toast.error('Scratch command failed', { description: errorMessage(error) });
        },
      ),
    [deck],
  );
  const { onPointerDownCapture, end } = useLockedDrag(enabled, {
    onStart: () => {
      link.grab();
      usePerformanceStore.getState().grab(deck);
    },
    onMove: (counts, grip) => {
      link.move(strokeSeconds(counts, usePlatterStore.getState(), grip));
    },
    onEnd: () => {
      link.release();
      const state = usePerformanceStore.getState();
      if (state.grabbedDeck === deck) state.letGo();
    },
  });

  // Esc and window blur let go of everything through the store.
  useEffect(
    () =>
      usePerformanceStore.subscribe((state, before) => {
        if (before.grabbedDeck === deck && state.grabbedDeck !== deck) end();
      }),
    [deck, end],
  );
  return { onPointerDownCapture };
}
