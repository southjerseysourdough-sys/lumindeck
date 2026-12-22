import { toast } from 'sonner';
import { engine, errorMessage } from '@/lib/engine/client';
import { deckSnapshot } from '@/stores/engine';

function report(error: unknown): void {
  toast.error('The engine did not respond', { description: errorMessage(error) });
}

export function toggleReverse(deck: number): void {
  const snapshot = deckSnapshot(deck);
  if (!snapshot || snapshot.trackId === 0) return;
  engine.reverse(deck, !snapshot.reverse).catch(report);
}

/** Slows the record to a stop. Again before it stands still, it is picked up. */
export function brake(deck: number): void {
  engine.brake(deck).catch(report);
}

/** Throws the record backwards. Again before it stands still, it is picked up. */
export function spinback(deck: number): void {
  engine.spinback(deck).catch(report);
}
