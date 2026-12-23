import { listen } from '@tauri-apps/api/event';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { engine } from '@/lib/engine/client';
import type { MidiDevice, MidiMessage } from '@/lib/engine/types';
import { LEVELS } from '@/lib/midi/levels';
import {
  assign,
  chooseControl,
  clear,
  createPlayer,
  readMapping,
  type Binding,
  type Mapping,
  type Target,
} from '@/lib/midi/mapping';
import { COMMANDS } from '@/lib/performance/keymap';
import { press, release, releaseEverything, targetDeck } from '@/lib/performance/perform';

/** How long to listen once a control moves: long enough to see whether it has a fine half. */
const LISTEN_MS = 250;

interface MidiState {
  devices: readonly MidiDevice[];
  /** What the controls do, for each controller by its name. Kept while it is not connected. */
  mappings: Readonly<Record<string, Mapping>>;
  /** Which target gets the next control that moves, and of which controller. */
  learning: { device: string; target: Target } | null;
  learn: (device: string, target: Target | null) => void;
  change: (device: string, change: (mapping: Mapping) => Mapping) => void;
}

const NOTHING: Mapping = {};

export const useMidiStore = create<MidiState>()(
  persist(
    (set) => ({
      devices: [],
      mappings: {},
      learning: null,
      learn: (device, target) => {
        seen = [];
        if (target) letGo();
        set({ learning: target && { device, target } });
      },
      change: (device, change) => {
        set((s) => ({
          mappings: { ...s.mappings, [device]: change(s.mappings[device] ?? NOTHING) },
        }));
      },
    }),
    {
      name: 'midi',
      partialize: ({ mappings }) => ({ mappings }),
      merge: (saved, state) => {
        const found = (saved as { mappings?: unknown } | null)?.mappings;
        const entries = typeof found === 'object' && found !== null ? Object.entries(found) : [];
        return {
          ...state,
          mappings: Object.fromEntries(entries.map(([name, m]) => [name, readMapping(m)])),
        };
      },
    },
  ),
);

export function deviceMapping(state: MidiState, device: string): Mapping {
  return state.mappings[device] ?? NOTHING;
}

/** Changes what is set for a target, as in turning it around. */
export function changeBinding(device: string, control: string, change: Partial<Binding>): void {
  useMidiStore.getState().change(device, (mapping) => {
    const binding = mapping[control];
    return binding ? { ...mapping, [control]: { ...binding, ...change } as Binding } : mapping;
  });
}

export function clearTarget(device: string, target: Target): void {
  useMidiStore.getState().change(device, (mapping) => clear(mapping, target));
}

let seen: MidiMessage[] = [];

/** Notes what moves. The first control that suits ends it a moment later. */
function listenTo(message: MidiMessage): void {
  const { learning } = useMidiStore.getState();
  if (learning?.device !== message.device) return;
  const waiting = chooseControl(seen, learning.target.type) !== null;
  seen.push(message);
  if (waiting || !chooseControl(seen, learning.target.type)) return;
  setTimeout(() => {
    const state = useMidiStore.getState();
    // Something else can have been chosen on the screen by now.
    if (state.learning !== learning) return;
    const chosen = chooseControl(seen, learning.target.type);
    if (!chosen) return;
    const { control, fine } = chosen;
    const binding: Binding = { ...learning.target, ...(fine && { fine }) };
    state.change(learning.device, (mapping) => assign(mapping, control, binding));
    state.learn(learning.device, null);
  }, LISTEN_MS);
}

const player = createPlayer({
  press: (id, deck, code) => {
    // The commands know "this deck" and "the other one"; a button on a controller belongs to one deck.
    press(COMMANDS[id].action(deck !== undefined && deck !== targetDeck(false)), code);
  },
  release,
  get: (id, deck) => LEVELS[id].get(deck),
  set: (id, deck, share) => {
    LEVELS[id].set(deck, share);
  },
});

/** While nobody follows the controllers, nothing would tell that a button came up. */
function letGo(): void {
  releaseEverything();
  player.forget();
}

export function receive(messages: readonly MidiMessage[]): void {
  for (const message of messages) {
    const state = useMidiStore.getState();
    if (state.learning) listenTo(message);
    else player.play(message, deviceMapping(state, message.device));
  }
}

/** Follows the controllers. Returns a stop function. */
export function startMidi(): () => void {
  let stopped = false;
  const setDevices = (devices: readonly MidiDevice[]) => {
    if (stopped) return;
    const gone = useMidiStore
      .getState()
      .devices.some(({ name }) => !devices.some((device) => device.name === name));
    if (gone) letGo();
    useMidiStore.setState({ devices });
  };
  const listeners = [
    listen<MidiDevice[]>('midi-devices', ({ payload }) => {
      setDevices(payload);
    }),
    listen<MidiMessage[]>('midi', ({ payload }) => {
      receive(payload);
    }),
  ];
  // Without an answer there are no controllers, and everything else works.
  void Promise.all(listeners)
    .then(() => engine.midiDevices())
    .then(setDevices)
    .catch(() => undefined);
  return () => {
    stopped = true;
    for (const listener of listeners)
      void listener
        .then((stop) => {
          stop();
        })
        .catch(() => undefined);
  };
}
