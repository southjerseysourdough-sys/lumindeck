import { useEffect, type RefObject } from 'react';
import { toast } from 'sonner';
import { engine, errorMessage } from '@/lib/engine/client';
import { deckSnapshot } from '@/stores/engine';
import { usePerformanceStore } from '@/stores/performance';

/** The nudge ends this long after the last wheel event. */
const WHEEL_REST_MS = 140;
/** Audio moved per wheel notch (100 units) on a stopped deck. */
const SCRUB_SECONDS = 0.02;

/**
 * Turning the wheel over a deck nudges it while it plays (away from you is faster) and moves the
 * record in fine steps while it is stopped.
 */
export function useWheelNudge(ref: RefObject<HTMLElement | null>, deck: number, enabled: boolean) {
  useEffect(() => {
    const element = ref.current;
    if (!element || !enabled) return;
    const code = `Wheel${String(deck)}`;
    let rest: ReturnType<typeof setTimeout> | undefined;
    let scrubbed: number | null = null;

    const stop = () => {
      clearTimeout(rest);
      scrubbed = null;
      usePerformanceStore.getState().releaseBend(code);
    };

    const onWheel = (event: WheelEvent) => {
      const snap = deckSnapshot(deck);
      if (event.deltaY === 0 || event.ctrlKey || !snap || snap.trackId === 0) return;
      // The page behind must not scroll along.
      event.preventDefault();
      clearTimeout(rest);
      rest = setTimeout(stop, WHEEL_REST_MS);
      if (snap.playing) {
        usePerformanceStore.getState().pressBend(code, event.deltaY < 0 ? 1 : -1, deck);
        return;
      }
      const from = scrubbed ?? snap.position / snap.sampleRate;
      const end = snap.framesTotal / snap.sampleRate;
      scrubbed = Math.min(end, Math.max(0, from - (event.deltaY / 100) * SCRUB_SECONDS));
      engine.seek(deck, scrubbed).catch((error: unknown) => {
        toast.error('Could not move the record', { description: errorMessage(error) });
      });
    };

    // React's wheel listeners are passive and cannot stop the page from scrolling.
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      element.removeEventListener('wheel', onWheel);
      stop();
    };
  }, [ref, deck, enabled]);
}
