import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { engine, errorMessage } from '@/lib/engine/client';
import { latestSender } from '@/lib/engine/latest';
import { NudgeMeter, SEARCH_SHARE } from '@/lib/performance/nudge';
import { strokeSeconds } from '@/lib/performance/scratch';
import { deckSnapshot } from '@/stores/engine';
import { usePerformanceStore } from '@/stores/performance';
import { usePlatterStore } from '@/stores/platter';
import { useLockedDrag } from './use-locked-drag';

interface Hand {
  meter: NudgeMeter;
  frame: number;
  search: { seconds: number; send: (seconds: number) => void } | null;
}

/**
 * Turning the platter without stopping it: the rim in vinyl mode, all of it in CDJ mode. A playing
 * deck runs faster or slower for as long as the hand moves, and by how fast it moves. A stopped one
 * is moved in fine steps, to find a cue.
 */
export function useNudgeGesture(deck: number, enabled: boolean) {
  const code = `Platter${String(deck)}`;
  const hand = useRef<Hand | null>(null);

  const { onPointerDownCapture, end } = useLockedDrag(enabled, {
    onStart: () => {
      const store = usePerformanceStore.getState();
      const now: Hand = { meter: new NudgeMeter(performance.now()), frame: 0, search: null };
      hand.current = now;
      store.setFocus(deck);
      store.pressBend(code, 1, deck, 0);
      let last = 0;
      const tick = () => {
        const bend = now.meter.read(performance.now());
        if (bend !== last) {
          last = bend;
          usePerformanceStore.getState().pressBend(code, bend < 0 ? -1 : 1, deck, Math.abs(bend));
        }
        now.frame = requestAnimationFrame(tick);
      };
      now.frame = requestAnimationFrame(tick);
    },
    onMove: (counts) => {
      const now = hand.current;
      const snapshot = deckSnapshot(deck);
      if (!now || !snapshot) return;
      const seconds = strokeSeconds(counts, usePlatterStore.getState());
      if (snapshot.playing) {
        now.search = null;
        now.meter.move(seconds);
        return;
      }
      const at = snapshot.position / snapshot.sampleRate;
      now.search ??= {
        seconds: at,
        send: latestSender(
          at,
          (to) => engine.seek(deck, to),
          (_, error) => {
            toast.error('Could not move the record', { description: errorMessage(error) });
          },
        ),
      };
      const end = snapshot.framesTotal / snapshot.sampleRate;
      const to = Math.min(end, Math.max(0, now.search.seconds + seconds * SEARCH_SHARE));
      now.search.seconds = to;
      now.search.send(to);
    },
    onEnd: () => {
      if (hand.current) cancelAnimationFrame(hand.current.frame);
      hand.current = null;
      usePerformanceStore.getState().releaseBend(code);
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
