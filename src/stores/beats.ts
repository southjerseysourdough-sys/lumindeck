import { toast } from 'sonner';
import { useFactsStore } from '@/stores/waveforms';

/** Seconds of every beat of the track on a deck, once they are known. */
export function deckBeats(deck: number): readonly number[] | undefined {
  const beats = useFactsStore.getState().decks[deck]?.tempo?.beats;
  return beats && beats.length > 1 ? beats : undefined;
}

export function useHasBeats(deck: number): boolean {
  return useFactsStore((s) => (s.decks[deck]?.tempo?.beats.length ?? 0) > 1);
}

/** The beats, or a word to the player about why nothing happens. */
export function neededBeats(deck: number): readonly number[] | undefined {
  const beats = deckBeats(deck);
  if (!beats) toast('No beats found in this track yet', { id: 'no-beats' });
  return beats;
}
