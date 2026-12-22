import { toast } from 'sonner';
import { create } from 'zustand';
import { engine, errorMessage } from '@/lib/engine/client';
import { latestSender } from '@/lib/engine/latest';
import {
  clampPercent,
  PITCH_RANGES,
  readRatio,
  toPercent,
  toRatio,
  type PitchRange,
  type PlatterSpeed,
} from '@/lib/performance/pitch';
import { useEngineStore } from '@/stores/engine';

/** Pitch fader, range key and 33/45 switch of one deck, moved by the mouse and the keyboard. */
export interface DeckPitch {
  speed: PlatterSpeed;
  range: PitchRange;
  percent: number;
}

interface PitchState {
  decks: Partial<Record<number, DeckPitch>>;
}

export const usePitchStore = create<PitchState>()(() => ({ decks: {} }));

const senders = new Map<number, (ratio: number) => void>();
const REST: DeckPitch = { speed: 33, range: 8, percent: 0 };

function fromRatio(ratio: number): DeckPitch {
  const switches = readRatio(ratio);
  return { ...switches, percent: toPercent(switches.speed, ratio) };
}

/** The controls as set, or read back from the engine's motor speed before the first change. */
export function deckPitch(deck: number): DeckPitch {
  const set = usePitchStore.getState().decks[deck];
  if (set) return set;
  const ratio = useEngineStore.getState().decks[deck]?.pitch;
  return ratio === undefined ? REST : fromRatio(ratio);
}

export function useDeckPitch(deck: number): DeckPitch {
  const set = usePitchStore((s) => s.decks[deck]);
  const ratio = useEngineStore((s) => s.decks[deck]?.pitch);
  return set ?? (ratio === undefined ? REST : fromRatio(ratio));
}

/** Shows what sync makes of the pitch, on a range that has room for it. */
function follow(deck: number, ratio: number): void {
  const now = deckPitch(deck);
  const percent = toPercent(now.speed, ratio);
  const range = PITCH_RANGES.find((r) => r >= now.range && r >= Math.abs(percent));
  const next = range ? { ...now, range, percent } : fromRatio(ratio);
  usePitchStore.setState((s) => ({ decks: { ...s.decks, [deck]: next } }));
  // The next move of the fader starts from here, whatever was sent last.
  senders.delete(deck);
}

/** Moves the pitch faders of synced decks along. Returns a stop function. */
export function startPitchFollow(): () => void {
  const shown = new Map<number, number>();
  return useEngineStore.subscribe(({ decks }) => {
    decks.forEach(({ following, pitch }, deck) => {
      if (!following) shown.delete(deck);
      else if (shown.get(deck) !== pitch) {
        shown.set(deck, pitch);
        follow(deck, pitch);
      }
    });
  });
}

function apply(deck: number, next: DeckPitch): void {
  const ratio = useEngineStore.getState().decks[deck]?.pitch;
  if (ratio === undefined) return;
  let send = senders.get(deck);
  if (!send) {
    send = latestSender(
      ratio,
      (value) => engine.setPitch(deck, value),
      (_, error) => {
        // Fall back to what the engine really has.
        usePitchStore.setState((s) => ({ decks: { ...s.decks, [deck]: undefined } }));
        toast.error('Could not change the pitch', { description: errorMessage(error) });
      },
    );
    senders.set(deck, send);
  }
  usePitchStore.setState((s) => ({ decks: { ...s.decks, [deck]: next } }));
  send(toRatio(next.speed, next.percent));
}

export function setPitchPercent(deck: number, percent: number): void {
  const now = deckPitch(deck);
  apply(deck, { ...now, percent: clampPercent(percent, now.range) });
}

export function setPlatterSpeed(deck: number, speed: PlatterSpeed): void {
  apply(deck, { ...deckPitch(deck), speed });
}

export function nextPitchRange(deck: number): void {
  const now = deckPitch(deck);
  const range = PITCH_RANGES[(PITCH_RANGES.indexOf(now.range) + 1) % PITCH_RANGES.length] ?? 8;
  const percent = clampPercent(now.percent, range);
  // Only the scale changes. Sending the same pitch again would end a sync.
  if (percent === now.percent) {
    usePitchStore.setState((s) => ({ decks: { ...s.decks, [deck]: { ...now, range } } }));
  } else if (!useEngineStore.getState().decks[deck]?.following) {
    apply(deck, { ...now, range, percent });
  } else {
    toast(`Sync needs more than ±${String(range)} % here`, { id: 'sync-range' });
  }
}
