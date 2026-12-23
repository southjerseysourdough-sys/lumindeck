import { toast } from 'sonner';
import { create } from 'zustand';
import { engine, errorMessage } from '@/lib/engine/client';
import { latestSender } from '@/lib/engine/latest';
import type { EqBand, MixerControl, MixerSnapshot } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';

/**
 * Mixer controls that the mouse, the keyboard and a controller move: kills, EQ, filters, faders,
 * trims, levels. Values set here show at once and win over the engine's snapshot; when the engine refuses one it is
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

/** A continuous control: only the latest value is sent while one is on its way. `index` is the deck or unit. */
function mixerLevel(
  name: string,
  read: (mixer: MixerSnapshot, index: number) => number | undefined,
  command: (index: number, value: number) => MixerControl,
) {
  const senders = new Map<number, (value: number) => void>();
  const keyOf = (index: number) => `${name}:${String(index)}`;
  const engineLevel = (index: number) => {
    const { mixer } = useEngineStore.getState();
    return mixer ? read(mixer, index) : undefined;
  };

  const useLevel = (index = 0): number => {
    const set = useToneStore((s) => s.levels[keyOf(index)]);
    const actual = useEngineStore((s) => (s.mixer ? read(s.mixer, index) : undefined) ?? 0);
    return set ?? actual;
  };

  const getLevel = (index = 0): number =>
    useToneStore.getState().levels[keyOf(index)] ?? engineLevel(index) ?? 0;

  const setLevel = (index: number, value: number): void => {
    const now = engineLevel(index);
    if (now === undefined) return;
    const key = keyOf(index);
    let send = senders.get(index);
    if (!send) {
      send = latestSender(
        now,
        (next) => engine.setMixer(command(index, next)),
        (_, error) => {
          useToneStore.setState((s) => ({ levels: { ...s.levels, [key]: undefined } }));
          toast.error(FAILURE, { description: errorMessage(error) });
        },
      );
      senders.set(index, send);
    }
    useToneStore.setState((s) => ({ levels: { ...s.levels, [key]: value } }));
    send(value);
  };

  return [useLevel, getLevel, setLevel] as const;
}

export const [useFilter, filterPosition, setFilter] = mixerLevel(
  'filter',
  (mixer, deck) => mixer.channels[deck]?.filter,
  (deck, position) => ({ type: 'filter', deck, position }),
);

export const [useFader, faderLevel, setFader] = mixerLevel(
  'fader',
  (mixer, deck) => mixer.channels[deck]?.fader,
  (deck, level) => ({ type: 'fader', deck, level }),
);

export const [useTrim, trimLevel, setTrim] = mixerLevel(
  'trim',
  (mixer, deck) => mixer.channels[deck]?.trimDb,
  (deck, db) => ({ type: 'trim', deck, db }),
);

const eqLevel = (band: EqBand) =>
  mixerLevel(
    `eq-${band}`,
    (mixer, deck) => mixer.channels[deck]?.eqDb[band],
    (deck, db) => ({ type: 'eq', deck, band, db }),
  );
/** For each band: the hook, the value now, and the way to set it. */
export const EQ = { low: eqLevel('low'), mid: eqLevel('mid'), high: eqLevel('high') };

export const [useMaster, masterLevel, setMaster] = mixerLevel(
  'master',
  (mixer) => mixer.masterDb,
  (_, db) => ({ type: 'master', db }),
);

export const [usePhonesMix, phonesMix, setPhonesMix] = mixerLevel(
  'phones-mix',
  (mixer) => mixer.phones.mix,
  (_, mix) => ({ type: 'phonesMix', mix }),
);

export const [usePhonesLevel, phonesLevel, setPhonesLevel] = mixerLevel(
  'phones-level',
  (mixer) => mixer.phones.levelDb,
  (_, db) => ({ type: 'phonesLevel', db }),
);

export const [useFxAmount, fxAmount, setFxAmount] = mixerLevel(
  'fx-amount',
  (mixer, unit) => mixer.fx[unit]?.amount,
  (unit, amount) => ({ type: 'fxAmount', unit, amount }),
);

/** Sends a channel to the headphones, or takes it off. */
export function togglePhonesCue(deck: number): void {
  const { mixer } = useEngineStore.getState();
  const channel = mixer?.channels[deck];
  if (!channel || mixer.phones.output === 'off') return;
  engine.setMixer({ type: 'cue', deck, on: !channel.cue }).catch((error: unknown) => {
    toast.error('Could not change the headphones', { description: errorMessage(error) });
  });
}

export function toggleKeyLock(deck: number): void {
  const now = useEngineStore.getState().decks[deck];
  if (!now) return;
  engine.setKeyLock(deck, !now.keyLock).catch((error: unknown) => {
    toast.error('Could not change key lock', { description: errorMessage(error) });
  });
}
