import { toast } from 'sonner';
import { engine, errorMessage } from '@/lib/engine/client';
import { deckSnapshot } from '@/stores/engine';
import { usePerformanceStore } from '@/stores/performance';
import { usePlatterStore } from '@/stores/platter';

/**
 * How long the hand stays on the record after the last key came up. One finger that goes from key to
 * key leaves a gap about this long, and the motor must not pull the record along in it.
 */
export const HAND_OFF_MS = 60;

/** A hand that keys put on a record. */
interface KeyHand {
  speed: number;
  /** Set once every key is up. */
  leaving?: ReturnType<typeof setTimeout>;
}

/**
 * Moves the records by the scratch keys that are held; the latest one decides. Returns a stop
 * function.
 */
export function startScratchSync(): () => void {
  const hands = new Map<number, KeyHand>();
  const failed = (error: unknown) => {
    toast.error('Scratch command failed', { description: errorMessage(error) });
  };
  const letGo = (deck: number) => {
    clearTimeout(hands.get(deck)?.leaving);
    hands.delete(deck);
    engine.scratchRelease(deck).catch(failed);
  };

  const stop = usePerformanceStore.subscribe((state, before) => {
    if (state.heldScratches === before.heldScratches && state.grabbedDeck === before.grabbedDeck) {
      return;
    }
    for (const deck of new Set([...hands.keys(), ...state.heldScratches.map((h) => h.deck)])) {
      const hand = hands.get(deck);
      if (state.grabbedDeck === deck) {
        // The mouse took the record over, and lets go of it as well.
        clearTimeout(hand?.leaving);
        hands.delete(deck);
        continue;
      }
      const held = state.heldScratches.filter((h) => h.deck === deck).at(-1);
      if (held) {
        const speed = held.direction * usePlatterStore.getState().keySpeed;
        clearTimeout(hand?.leaving);
        hands.set(deck, { speed });
        if (hand?.speed !== speed) engine.scratchPush(deck, speed).catch(failed);
      } else if (hand && hand.leaving === undefined) {
        const snapshot = deckSnapshot(deck);
        if (hand.speed > 0 && snapshot?.playing && !snapshot.reverse) {
          // A stroke forward runs on into the music.
          letGo(deck);
          continue;
        }
        engine.scratchPush(deck, 0).catch(failed);
        hands.set(deck, { speed: 0, leaving: setTimeout(letGo, HAND_OFF_MS, deck) });
      }
    }
  });
  return () => {
    stop();
    for (const deck of [...hands.keys()]) letGo(deck);
  };
}
