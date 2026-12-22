import { toast } from 'sonner';
import { engine, errorMessage } from '@/lib/engine/client';
import { neededBeats } from '@/stores/beats';
import { deckSnapshot } from '@/stores/engine';

/** Turns the sync switch of a deck on or off. The engine decides which deck leads. */
export function toggleSync(deck: number): void {
  const snapshot = deckSnapshot(deck);
  if (!snapshot || (!snapshot.sync && (snapshot.trackId === 0 || !neededBeats(deck)))) return;
  engine.sync(deck, !snapshot.sync).catch((error: unknown) => {
    toast.error('The engine did not respond', { description: errorMessage(error) });
  });
}
