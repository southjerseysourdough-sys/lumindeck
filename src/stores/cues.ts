import { toast } from 'sonner';
import { create } from 'zustand';
import { engine, errorMessage } from '@/lib/engine/client';
import type { HotCue } from '@/lib/engine/types';
import { snapToBeat } from '@/lib/performance/beats';
import { deckBeats } from '@/stores/beats';
import { deckSnapshot, heardSeconds } from '@/stores/engine';
import { showLoopLength, useLoopsStore } from '@/stores/loops';
import { snapping } from '@/stores/snap';
import { useTracksStore } from '@/stores/tracks';

/** The eight hot cues; `null` where there is none. */
export type HotCues = readonly (HotCue | null)[];

interface DeckCues {
  trackId: number;
  cues: HotCues;
}

interface CuesState {
  /** Missing until the track's saved cues are known. */
  decks: Record<number, DeckCues | undefined>;
  /** Cue keys and pads that are down. The deck is fixed when one goes down. */
  held: { code: string; deck: number }[];
}

export const useCuesStore = create<CuesState>()(() => ({ decks: {}, held: [] }));

export function deckCues(deck: number): DeckCues | undefined {
  return useCuesStore.getState().decks[deck];
}

function report(error: unknown): void {
  toast.error('The engine did not respond', { description: errorMessage(error) });
}

function hold(code: string, deck: number): void {
  useCuesStore.setState((s) => ({
    held: [...s.held.filter((h) => h.code !== code), { code, deck }],
  }));
}

/** The cue button of a deck goes down. `code` names the key or button for {@link releaseCue}. */
export function pressCue(deck: number, code: string): void {
  if (!deckSnapshot(deck)?.trackId) return;
  hold(code, deck);
  engine.cue(deck, snapping()).catch(report);
}

/**
 * A hot cue goes down: jumps to it, or fills it if it was empty, with the loop that is on or with the
 * place where the track is now.
 */
export function pressHotCue(deck: number, slot: number, code: string): void {
  const snapshot = deckSnapshot(deck);
  const set = deckCues(deck);
  // While a track loads, the engine and the page may be on different tracks.
  if (!set || snapshot?.trackId !== set.trackId) return;
  const cue = set.cues[slot];
  if (cue) {
    hold(code, deck);
    if (cue.end !== null) showLoopLength(deck, cue.seconds, cue.end);
    engine.hotCue(deck, cue, snapping()).catch(report);
    return;
  }
  const { looping, loopStart, loopEnd, sampleRate } = snapshot;
  const rolling = useLoopsStore.getState().rolls.some((r) => r.deck === deck);
  if (looping && !rolling) {
    const saved = { seconds: loopStart / sampleRate, end: loopEnd / sampleRate };
    putHotCue(deck, set.trackId, slot, saved);
    return;
  }
  const now = heardSeconds(snapshot);
  const seconds = snapping() ? snapToBeat(deckBeats(deck), now) : now;
  putHotCue(deck, set.trackId, slot, { seconds, end: null });
}

/** A key or pad comes up. The deck goes back once nothing holds a cue on it any more. */
export function releaseCue(code: string): void {
  const { held } = useCuesStore.getState();
  const released = held.find((h) => h.code === code);
  if (!released) return;
  const left = held.filter((h) => h !== released);
  useCuesStore.setState({ held: left });
  if (!left.some((h) => h.deck === released.deck)) engine.cueEnd(released.deck).catch(report);
}

export function releaseCues(): void {
  for (const { code } of useCuesStore.getState().held) releaseCue(code);
}

export function clearHotCue(deck: number, slot: number): void {
  const set = deckCues(deck);
  const cue = set?.cues[slot];
  if (!set || !cue) return;
  putHotCue(deck, set.trackId, slot, null);
  toast(`${cue.end === null ? 'Hot cue' : 'Loop'} ${String(slot + 1)} cleared`, {
    action: {
      label: 'Undo',
      onClick: () => {
        putHotCue(deck, set.trackId, slot, cue);
      },
    },
  });
}

/** Changes are saved one after the other, so the last one always wins. */
let saving: Promise<unknown> = Promise.resolve();

function putHotCue(deck: number, trackId: number, slot: number, cue: HotCue | null): void {
  if (deckCues(deck)?.trackId !== trackId) {
    toast.error('That track is no longer on the deck');
    return;
  }
  useCuesStore.setState((s) => {
    const cues = s.decks[deck]?.cues.map((old, n) => (n === slot ? cue : old)) ?? [];
    return { decks: { ...s.decks, [deck]: { trackId, cues } } };
  });
  saving = saving
    .then(() => engine.saveHotCue(deck, trackId, slot, cue))
    .catch((error: unknown) => {
      toast.error('The hot cue could not be saved', { description: errorMessage(error) });
    });
}

/** Fetches the saved hot cues of every track that lands on a deck. Returns a stop function. */
export function startCueSync(): () => void {
  const known = new Map<number, number | undefined>();
  const update = () => {
    for (const [key, entry] of Object.entries(useTracksStore.getState().decks)) {
      const deck = Number(key);
      const trackId = entry?.track?.trackId;
      if (trackId === known.get(deck)) continue;
      known.set(deck, trackId);
      useCuesStore.setState((s) => ({ decks: { ...s.decks, [deck]: undefined } }));
      if (trackId === undefined) continue;
      const show = (cues: HotCues) => {
        if (known.get(deck) !== trackId) return;
        useCuesStore.setState((s) => ({ decks: { ...s.decks, [deck]: { trackId, cues } } }));
      };
      // The last change may still be on its way to the library.
      saving
        .then(() => engine.hotCues(deck, trackId))
        .then(show)
        .catch((error: unknown) => {
          if (known.get(deck) !== trackId) return;
          toast.error('The hot cues could not be read', { description: errorMessage(error) });
        });
    }
  };
  update();
  const stop = useTracksStore.subscribe(update);
  return () => {
    stop();
    useCuesStore.setState({ decks: {}, held: [] });
  };
}
