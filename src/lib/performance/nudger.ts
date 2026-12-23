import { toast } from 'sonner';
import { engine, errorMessage } from '@/lib/engine/client';
import { latestSender } from '@/lib/engine/latest';
import { deckSnapshot } from '@/stores/engine';
import { usePerformanceStore } from '@/stores/performance';
import { NudgeMeter, SEARCH_SHARE } from './nudge';

interface Hand {
  meter: NudgeMeter;
  frame: number;
  search: { seconds: number; send: (seconds: number) => void } | null;
}

/**
 * A hand that turns the platter without stopping it. A playing deck runs faster or slower for as
 * long as the hand moves, and by how fast it moves. A stopped one is moved in fine steps, to find a
 * cue. `code` names the hand among everything else that is held.
 */
export class Nudger {
  private hand: Hand | null = null;

  constructor(
    private readonly deck: number,
    private readonly code: string,
  ) {}

  start(): void {
    this.end();
    const hand: Hand = { meter: new NudgeMeter(performance.now()), frame: 0, search: null };
    this.hand = hand;
    usePerformanceStore.getState().pressBend(this.code, 1, this.deck, 0);
    let last = 0;
    const tick = () => {
      const bend = hand.meter.read(performance.now());
      if (bend !== last) {
        last = bend;
        usePerformanceStore
          .getState()
          .pressBend(this.code, bend < 0 ? -1 : 1, this.deck, Math.abs(bend));
      }
      hand.frame = requestAnimationFrame(tick);
    };
    hand.frame = requestAnimationFrame(tick);
  }

  move(seconds: number): void {
    const { hand, deck } = this;
    const snapshot = deckSnapshot(deck);
    if (!hand || !snapshot || snapshot.trackId === 0) return;
    if (snapshot.playing) {
      hand.search = null;
      hand.meter.move(seconds);
      return;
    }
    const at = snapshot.position / snapshot.sampleRate;
    hand.search ??= {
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
    const to = Math.min(end, Math.max(0, hand.search.seconds + seconds * SEARCH_SHARE));
    hand.search.seconds = to;
    hand.search.send(to);
  }

  end(): void {
    if (!this.hand) return;
    cancelAnimationFrame(this.hand.frame);
    this.hand = null;
    usePerformanceStore.getState().releaseBend(this.code);
  }
}
