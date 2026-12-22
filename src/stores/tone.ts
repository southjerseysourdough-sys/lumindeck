import { toast } from 'sonner';
import { create } from 'zustand';
import { engine, errorMessage } from '@/lib/engine/client';
import { latestSender } from '@/lib/engine/latest';
import type { EqBand } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';

/**
 * EQ kills and filters, which both the keyboard and the mouse move. Values set here show at once
 * and win over the engine's snapshot; when the engine refuses one it is dropped, so the control
 * falls back to what the engine really has.
 */
interface ToneState {
  kills: Partial<Record<string, boolean>>;
  filters: Partial<Record<number, number>>;
}

export const useToneStore = create<ToneState>()(() => ({ kills: {}, filters: {} }));

const FAILURE = 'Could not update the mixer';
const killKey = (deck: number, band: EqBand) => `${String(deck)}:${band}`;
const filterSenders = new Map<number, (position: number) => void>();

function engineChannel(deck: number) {
  return useEngineStore.getState().mixer?.channels[deck];
}

export function useKill(deck: number, band: EqBand): boolean {
  const set = useToneStore((s) => s.kills[killKey(deck, band)]);
  const actual = useEngineStore((s) => s.mixer?.channels[deck]?.kills[band] ?? false);
  return set ?? actual;
}

export function useFilter(deck: number): number {
  const set = useToneStore((s) => s.filters[deck]);
  const actual = useEngineStore((s) => s.mixer?.channels[deck]?.filter ?? 0);
  return set ?? actual;
}

export function filterPosition(deck: number): number {
  return useToneStore.getState().filters[deck] ?? engineChannel(deck)?.filter ?? 0;
}

/** Every toggle is sent, in order: a kill punched on and off within a beat must be heard. */
export function toggleKill(deck: number, band: EqBand): void {
  const channel = engineChannel(deck);
  if (!channel) return;
  const key = killKey(deck, band);
  const on = !(useToneStore.getState().kills[key] ?? channel.kills[band]);
  useToneStore.setState((s) => ({ kills: { ...s.kills, [key]: on } }));
  engine.setMixer({ type: 'kill', deck, band, on }).catch((error: unknown) => {
    useToneStore.setState((s) => ({ kills: { ...s.kills, [key]: undefined } }));
    toast.error(FAILURE, { description: errorMessage(error) });
  });
}

export function setFilter(deck: number, position: number): void {
  const channel = engineChannel(deck);
  if (!channel) return;
  let send = filterSenders.get(deck);
  if (!send) {
    send = latestSender(
      channel.filter,
      (value) => engine.setMixer({ type: 'filter', deck, position: value }),
      (_, error) => {
        useToneStore.setState((s) => ({ filters: { ...s.filters, [deck]: undefined } }));
        toast.error(FAILURE, { description: errorMessage(error) });
      },
    );
    filterSenders.set(deck, send);
  }
  useToneStore.setState((s) => ({ filters: { ...s.filters, [deck]: position } }));
  send(position);
}
