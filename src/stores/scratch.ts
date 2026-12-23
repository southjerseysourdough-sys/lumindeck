import { toast } from 'sonner';
import { engine, errorMessage } from '@/lib/engine/client';
import { strokeTime } from '@/lib/performance/scratch';
import { usePerformanceStore } from '@/stores/performance';
import { usePlatterStore } from '@/stores/platter';

/**
 * Moves the records by the scratch keys that are held; the latest one decides. A key pulls or pushes
 * the record a stroke away from where it was, and when the last one comes up the record goes back
 * there and the hand lets go. The engine makes the movement. Returns a stop function.
 */
export function startScratchSync(): () => void {
  /** The way each record is held by keys. */
  const hands = new Map<number, -1 | 1>();
  const stroke = (deck: number, direction: -1 | 0 | 1) => {
    const settings = usePlatterStore.getState();
    engine
      .scratchStroke(deck, direction * settings.strokeLength, strokeTime(settings))
      .catch((error: unknown) => {
        toast.error('Scratch command failed', { description: errorMessage(error) });
      });
  };
  const goBack = (deck: number) => {
    hands.delete(deck);
    stroke(deck, 0);
  };

  const stop = usePerformanceStore.subscribe((state, before) => {
    if (state.heldScratches === before.heldScratches && state.grabbedDeck === before.grabbedDeck) {
      return;
    }
    for (const deck of new Set([...hands.keys(), ...state.heldScratches.map((h) => h.deck)])) {
      if (state.grabbedDeck === deck) {
        // The mouse took the record over, and lets go of it as well.
        hands.delete(deck);
        continue;
      }
      const held = state.heldScratches.filter((h) => h.deck === deck).at(-1);
      if (!held) goBack(deck);
      else if (hands.get(deck) !== held.direction) {
        hands.set(deck, held.direction);
        stroke(deck, held.direction);
      }
    }
  });
  return () => {
    stop();
    for (const deck of [...hands.keys()]) goBack(deck);
  };
}
