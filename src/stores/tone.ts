import { toast } from 'sonner';
import { create } from 'zustand';
import { engine, errorMessage } from '@/lib/engine/client';
import { latestSender } from '@/lib/engine/latest';
import type { EqBand, MixerChannel, MixerControl } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';

/**
 * Channel controls that both the keyboard and the mouse move, or that more than one part of the
 * screen does: EQ kills, filters, faders and trims. Values
 * set here show at once and win over the engine's snapshot; when the engine refuses one it is
 * dropped, so the control falls back to what the engine really has.
 */
interface ToneState {
  kills: Partial<Record<string, boolean>>;
  levels: Partial<Record<string, number>>;
}

export const useToneStore = create<ToneState>()(() => ({ kills: {}, levels: {} }));

const FAILURE = 'Could not update the mixer';
const killKey = (deck: number, band: EqBand) => `${String(deck)}:${band}`;

function engineChannel(deck: number) {
  return useEngineStore.getState().mixer?.channels[deck];
}

export function useKill(deck: number, band: EqBand): boolean {
  const set = useToneStore((s) => s.kills[killKey(deck, band)]);
  const actual = useEngineStore((s) => s.mixer?.channels[deck]?.kills[band] ?? false);
  return set ?? actual;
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

/** A continuous channel control: only the latest value is sent while one is on its way. */
function channelLevel(
  name: string,
  read: (channel: MixerChannel) => number,
  command: (deck: number, value: number) => MixerControl,
) {
  const senders = new Map<number, (value: number) => void>();
  const keyOf = (deck: number) => `${name}:${String(deck)}`;

  const useLevel = (deck: number): number => {
    const set = useToneStore((s) => s.levels[keyOf(deck)]);
    const actual = useEngineStore((s) => {
      const channel = s.mixer?.channels[deck];
      return channel ? read(channel) : 0;
    });
    return set ?? actual;
  };

  const getLevel = (deck: number): number => {
    const channel = engineChannel(deck);
    return useToneStore.getState().levels[keyOf(deck)] ?? (channel ? read(channel) : 0);
  };

  const setLevel = (deck: number, value: number): void => {
    const channel = engineChannel(deck);
    if (!channel) return;
    const key = keyOf(deck);
    let send = senders.get(deck);
    if (!send) {
      send = latestSender(
        read(channel),
        (next) => engine.setMixer(command(deck, next)),
        (_, error) => {
          useToneStore.setState((s) => ({ levels: { ...s.levels, [key]: undefined } }));
          toast.error(FAILURE, { description: errorMessage(error) });
        },
      );
      senders.set(deck, send);
    }
    useToneStore.setState((s) => ({ levels: { ...s.levels, [key]: value } }));
    send(value);
  };

  return [useLevel, getLevel, setLevel] as const;
}

export const [useFilter, filterPosition, setFilter] = channelLevel(
  'filter',
  (channel) => channel.filter,
  (deck, position) => ({ type: 'filter', deck, position }),
);

export const [useFader, faderLevel, setFader] = channelLevel(
  'fader',
  (channel) => channel.fader,
  (deck, level) => ({ type: 'fader', deck, level }),
);

export const [useTrim, , setTrim] = channelLevel(
  'trim',
  (channel) => channel.trimDb,
  (deck, db) => ({ type: 'trim', deck, db }),
);
