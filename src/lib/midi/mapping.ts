import type { MidiMessage } from '@/lib/engine/types';
import { CONTROLLER } from '@/lib/performance/perform';
import { SECONDS_PER_TURN } from '@/lib/performance/platter';
import { COMMAND_IDS, COMMANDS, type CommandId } from '@/lib/performance/keymap';
import { jogSteps, type JogFeel } from './jog';
import { LEVEL_IDS, LEVELS, type LevelId } from './levels';

/** What a knob, fader or button of a controller is for. Without `deck` it is for the whole mixer. */
export type Target =
  | { type: 'command'; id: CommandId; deck?: number | undefined }
  | { type: 'level'; id: LevelId; deck?: number | undefined }
  /** The wheel itself, and the plate on top of it that feels a hand. */
  | { type: 'jog'; id: 'turn' | 'touch'; deck?: number | undefined };

export type Binding = Target & {
  /** A second control, 32 further on, sends 7 more bits. */
  fine?: boolean;
  /** Up is down. */
  inverted?: boolean;
  /** How a jog wheel counts. */
  feel?: JogFeel;
};

/** What the controls of one controller do, by the name of the control. */
export type Mapping = Readonly<Record<string, Binding>>;

/** A control of a controller: which kind, on which channel, and its number. */
export function controlOf({ kind, channel, number }: Omit<MidiMessage, 'device' | 'value'>) {
  return kind === 'bend'
    ? `bend:${String(channel)}`
    : `${kind}:${String(channel)}:${String(number)}`;
}

/** As manuals name it. */
export function controlName(control: string): string {
  const [kind, channel = '', number = ''] = control.split(':');
  if (kind === 'bend') return `Bend, ch ${channel}`;
  return `${kind === 'note' ? 'Note' : 'CC'} ${number}, ch ${channel}`;
}

export function sameTarget(a: Target, b: Target): boolean {
  return a.type === b.type && a.id === b.id && a.deck === b.deck;
}

/** Gives a control to a target. It does nothing else then, and the target has no other control. */
export function assign(mapping: Mapping, control: string, binding: Binding): Mapping {
  return { ...clear(mapping, binding), [control]: binding };
}

export function clear(mapping: Mapping, target: Target): Mapping {
  return Object.fromEntries(
    Object.entries(mapping).filter(([, binding]) => !sameTarget(binding, target)),
  );
}

/** Whether each deck has its own button for a command. */
export const perDeckCommand = (id: CommandId) => 'otherDeck' in COMMANDS[id].action(false);

/** The saved mapping, without what this version does not know. */
export function readMapping(saved: unknown): Mapping {
  if (typeof saved !== 'object' || saved === null) return {};
  const known = (entry: [string, unknown]): entry is [string, Binding] => {
    const binding = entry[1] as Partial<Binding> | null;
    if (typeof binding !== 'object' || binding === null) return false;
    const { type, id, deck } = binding;
    if (type === 'jog') {
      const { coding, steps } = binding.feel ?? {};
      const known =
        (coding === 'offset' || coding === 'wrapped') && Number.isFinite(steps) && steps !== 0;
      return (deck === 0 || deck === 1) && (id === 'touch' || (id === 'turn' && known));
    }
    const command = type === 'command' ? COMMAND_IDS.find((known) => known === id) : undefined;
    const level = type === 'level' ? LEVEL_IDS.find((known) => known === id) : undefined;
    if (!command && !level) return false;
    const perDeck = command
      ? perDeckCommand(command)
      : level !== undefined && LEVELS[level].perDeck;
    return perDeck ? deck === 0 || deck === 1 : deck === undefined;
  };
  return Object.fromEntries(Object.entries(saved).filter(known));
}

const HALF = 64;
/** The number of the control that sends the fine half of another one. */
const FINE = 32;

/**
 * Which control was meant, from everything that came while somebody moved it. `null` if it does not
 * suit: a button cannot be a fader, and a knob that is turned is no button.
 */
export function chooseControl(
  seen: readonly MidiMessage[],
  type: Target['type'],
): { control: string; fine: boolean } | null {
  const counts = new Map<string, { message: MidiMessage; count: number }>();
  for (const message of seen) {
    const suits =
      type === 'level'
        ? message.kind !== 'note'
        : message.kind === 'note'
          ? message.value > 0
          : message.kind === 'control' && message.value === 127;
    if (!suits) continue;
    const control = controlOf(message);
    counts.set(control, { message, count: (counts.get(control)?.count ?? 0) + 1 });
  }
  // The most used one: a hand brushes against others. The first one if there are two.
  const all = [...counts.entries()].sort(([, a], [, b]) => b.count - a.count);
  const first = all[0];
  if (!first) return null;
  if (type !== 'level') return { control: first[0], fine: false };
  const { message } = first[1];
  const at = (number: number) => controlOf({ ...message, number });
  if (message.kind === 'control') {
    if (message.number < FINE) {
      return { control: first[0], fine: counts.has(at(message.number + FINE)) };
    }
    if (message.number < 2 * FINE && counts.has(at(message.number - FINE))) {
      return { control: at(message.number - FINE), fine: true };
    }
  }
  return { control: first[0], fine: false };
}

/** From 0 to 1. The middle of a knob is exactly 0.5, although it has no middle step. */
export function shareOf(value: number, bits: 7 | 14): number {
  const middle = 2 ** (bits - 1);
  return value <= middle ? value / (2 * middle) : 0.5 + (value - middle) / (middle - 1) / 2;
}

/** How near a fader has to be to take over. */
const NEAR = 0.02;

interface ControlState {
  down: boolean;
  /** The coarse half that waits for the fine one. */
  coarse: number;
  /** Where the fader is. */
  share: number | null;
  /** What it set last. As long as that still holds, the fader is in charge. */
  set: number | null;
}

export interface Effects {
  press: (id: CommandId, deck: number | undefined, code: string) => void;
  release: (code: string) => void;
  get: (id: LevelId, deck: number) => number;
  set: (id: LevelId, deck: number, share: number) => void;
  /** A jog wheel turned by so much of the record. */
  turn: (deck: number, seconds: number) => void;
  touch: (deck: number, down: boolean) => void;
}

/**
 * Turns messages into what they are for. A knob or fader that is somewhere else than the value on the
 * screen does nothing until it gets there, so nothing ever jumps.
 */
export function createPlayer(effects: Effects) {
  const states = new Map<string, ControlState>();

  const move = (state: ControlState, id: LevelId, deck: number, share: number) => {
    const now = effects.get(id, deck);
    const before = state.share;
    state.share = share;
    const inCharge = state.set !== null && Math.abs(state.set - now) < 0.001;
    const arrived =
      Math.abs(share - now) <= NEAR ||
      (before !== null && Math.min(before, share) <= now && now <= Math.max(before, share));
    if (!inCharge && !arrived) {
      state.set = null;
      return;
    }
    effects.set(id, deck, share);
    // Read back, as a control can round or stop short.
    state.set = effects.get(id, deck);
  };

  const play = (message: MidiMessage, mapping: Mapping) => {
    const { device, kind, number, value } = message;
    let control = controlOf(message);
    let binding = mapping[control];
    let half: 'coarse' | 'fine' | null = binding?.fine ? 'coarse' : null;
    if (!binding && kind === 'control' && number >= FINE && number < 2 * FINE) {
      control = controlOf({ ...message, number: number - FINE });
      binding = mapping[control];
      if (!binding?.fine) return;
      half = 'fine';
    }
    if (!binding) return;
    const code = `${CONTROLLER}${device}:${control}`;
    let state = states.get(code);
    if (!state) {
      state = { down: false, coarse: 0, share: null, set: null };
      states.set(code, state);
    }
    if (binding.type === 'jog' && binding.id === 'turn') {
      const { feel, deck = 0 } = binding;
      if (feel) effects.turn(deck, (jogSteps(value, feel.coding) / feel.steps) * SECONDS_PER_TURN);
      return;
    }
    if (binding.type !== 'level') {
      const down = kind === 'note' ? value > 0 : value >= HALF;
      if (down === state.down) return;
      state.down = down;
      if (binding.type === 'jog') effects.touch(binding.deck ?? 0, down);
      else if (down) effects.press(binding.id, binding.deck, code);
      else effects.release(code);
      return;
    }
    if (half === 'coarse') {
      state.coarse = value;
      return;
    }
    const share =
      half === 'fine'
        ? shareOf(state.coarse * 128 + value, 14)
        : shareOf(value, kind === 'bend' ? 14 : 7);
    move(state, binding.id, binding.deck ?? 0, binding.inverted ? 1 - share : share);
  };

  /** Forgets where everything is and what is held. */
  const forget = () => {
    states.clear();
  };

  return { play, forget };
}
