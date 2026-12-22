import { toast } from 'sonner';
import { create } from 'zustand';
import { predictPosition } from '@/lib/engine/clock';
import { engine, errorMessage } from '@/lib/engine/client';
import { deckSnapshot, engineClock } from '@/stores/engine';
import { useTracksStore } from '@/stores/tracks';

/** Seconds of each hot cue; `null` where there is none. */
export type HotCues = readonly (number | null)[];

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
  engine.cue(deck).catch(report);
}

/** A hot cue goes down: jumps to it, or puts it where the track is now if it was empty. */
export function pressHotCue(deck: number, slot: number, code: string): void {
  const snapshot = deckSnapshot(deck);
  const set = deckCues(deck);
  // While a track loads, the engine and the page may be on different tracks.
  if (!set || snapshot?.trackId !== set.trackId) return;
  const seconds = set.cues[slot] ?? null;
  if (seconds !== null) {
    hold(code, deck);
    engine.hotCue(deck, seconds).catch(report);
    return;
  }
  // What is heard now, not what the engine last reported.
  const position = engineClock.ready
    ? predictPosition(snapshot, engineClock.engineNs(performance.now()))
    : snapshot.position;
  putHotCue(deck, set.trackId, slot, Math.max(0, position / Math.max(snapshot.sampleRate, 1)));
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
  const seconds = set?.cues[slot] ?? null;
  if (!set || seconds === null) return;
  putHotCue(deck, set.trackId, slot, null);
  toast(`Hot cue ${String(slot + 1)} cleared`, {
    action: {
      label: 'Undo',
      onClick: () => {
        putHotCue(deck, set.trackId, slot, seconds);
      },
    },
  });
}

/** Changes are saved one after the other, so the last one always wins. */
let saving: Promise<unknown> = Promise.resolve();

function putHotCue(deck: number, trackId: number, slot: number, seconds: number | null): void {
  if (deckCues(deck)?.trackId !== trackId) {
    toast.error('That track is no longer on the deck');
    return;
  }
  useCuesStore.setState((s) => {
    const cues = s.decks[deck]?.cues.map((old, n) => (n === slot ? seconds : old)) ?? [];
    return { decks: { ...s.decks, [deck]: { trackId, cues } } };
  });
  saving = saving
    .then(() => engine.saveHotCue(deck, trackId, slot, seconds))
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
