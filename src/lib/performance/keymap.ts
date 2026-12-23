import type { EqBand } from '@/lib/engine/types';

/** Actions the performance keys trigger. See docs/performance-ui.md section 3. */
export type PerformanceAction =
  | { type: 'playPause'; otherDeck: boolean }
  | { type: 'cue'; otherDeck: boolean }
  | { type: 'hotCue'; slot: number; otherDeck: boolean }
  | { type: 'sync'; otherDeck: boolean }
  | { type: 'reverse'; otherDeck: boolean }
  | { type: 'brake'; otherDeck: boolean }
  | { type: 'spinback'; otherDeck: boolean }
  | { type: 'loop'; otherDeck: boolean }
  | { type: 'loopSize'; direction: -1 | 1; otherDeck: boolean }
  | { type: 'reloop'; otherDeck: boolean }
  | { type: 'roll'; otherDeck: boolean }
  | { type: 'loopIn'; otherDeck: boolean }
  | { type: 'loopOut'; otherDeck: boolean }
  | { type: 'jump'; direction: -1 | 1; otherDeck: boolean }
  | { type: 'scratch'; direction: -1 | 1; otherDeck: boolean }
  | { type: 'cut' }
  | { type: 'toggleFaderMode' }
  | { type: 'snap' }
  | { type: 'glide'; direction: -1 | 1 }
  | { type: 'centre' }
  | { type: 'kill'; band: EqBand; otherDeck: boolean }
  | { type: 'sweep'; direction: -1 | 1; otherDeck: boolean }
  | { type: 'fx'; unit: number }
  | { type: 'bend'; direction: -1 | 1; otherDeck: boolean }
  | { type: 'pitch'; direction: -1 | 1; otherDeck: boolean }
  | { type: 'level'; direction: -1 | 1; otherDeck: boolean }
  | { type: 'swapFocus' }
  | { type: 'library' }
  | { type: 'help' }
  | { type: 'keyLock' | 'phonesCue'; otherDeck: boolean }
  | { type: 'releaseAll' };

/** Keys that act only while held; their keyup ends the action. */
export const HELD_ACTIONS = new Set<PerformanceAction['type']>([
  'cue',
  'hotCue',
  'roll',
  'scratch',
  'cut',
  'glide',
  'sweep',
  'bend',
  'pitch',
  'level',
]);

interface Command {
  group: string;
  name: string;
  /** Physical keys (`KeyboardEvent.code`, so AZERTY and other layouts keep the same places). */
  keys: readonly string[];
  /** The other deck is meant while Shift is held. Not every action has one. */
  action: (otherDeck: boolean) => PerformanceAction;
}

const hotCue = (slot: number): Command => ({
  group: 'Hot cues',
  name: `Hot cue ${String(slot + 1)}`,
  keys: [`Digit${String(slot + 1)}`],
  action: (otherDeck) => ({ type: 'hotCue', slot, otherDeck }),
});

/** Everything a key can do, with the keys it has unless they are changed. */
export const COMMANDS = {
  play: {
    group: 'Deck',
    name: 'Play or pause',
    keys: ['Space'],
    action: (otherDeck) => ({ type: 'playPause', otherDeck }),
  },
  cue: {
    group: 'Deck',
    name: 'Cue',
    keys: ['KeyA'],
    action: (otherDeck) => ({ type: 'cue', otherDeck }),
  },
  sync: {
    group: 'Deck',
    name: 'Sync',
    keys: ['KeyS'],
    action: (otherDeck) => ({ type: 'sync', otherDeck }),
  },
  reverse: {
    group: 'Deck',
    name: 'Reverse',
    keys: ['KeyY'],
    action: (otherDeck) => ({ type: 'reverse', otherDeck }),
  },
  brake: {
    group: 'Deck',
    name: 'Brake',
    keys: ['KeyB'],
    action: (otherDeck) => ({ type: 'brake', otherDeck }),
  },
  spinback: {
    group: 'Deck',
    name: 'Spinback',
    keys: ['KeyV'],
    action: (otherDeck) => ({ type: 'spinback', otherDeck }),
  },
  keyLock: {
    group: 'Deck',
    name: 'Key lock',
    keys: [],
    action: (otherDeck) => ({ type: 'keyLock', otherDeck }),
  },
  swapFocus: {
    group: 'Deck',
    name: 'Keys to the other deck',
    keys: ['Backquote'],
    action: () => ({ type: 'swapFocus' }),
  },
  scratchForward: {
    group: 'Scratch, while held',
    name: 'Push ahead and back',
    keys: ['ArrowRight', 'ArrowUp', 'Numpad6', 'Numpad8'],
    action: (otherDeck) => ({ type: 'scratch', direction: 1, otherDeck }),
  },
  scratchBack: {
    group: 'Scratch, while held',
    name: 'Pull back and forth',
    keys: ['ArrowLeft', 'ArrowDown', 'Numpad4', 'Numpad2'],
    action: (otherDeck) => ({ type: 'scratch', direction: -1, otherDeck }),
  },
  hotCue1: hotCue(0),
  hotCue2: hotCue(1),
  hotCue3: hotCue(2),
  hotCue4: hotCue(3),
  hotCue5: hotCue(4),
  hotCue6: hotCue(5),
  hotCue7: hotCue(6),
  hotCue8: hotCue(7),
  loop: {
    group: 'Loops',
    name: 'Loop on or off',
    keys: ['KeyQ'],
    action: (otherDeck) => ({ type: 'loop', otherDeck }),
  },
  loopHalf: {
    group: 'Loops',
    name: 'Half as long',
    keys: ['KeyW'],
    action: (otherDeck) => ({ type: 'loopSize', direction: -1, otherDeck }),
  },
  loopDouble: {
    group: 'Loops',
    name: 'Twice as long',
    keys: ['KeyE'],
    action: (otherDeck) => ({ type: 'loopSize', direction: 1, otherDeck }),
  },
  reloop: {
    group: 'Loops',
    name: 'Back into the last loop',
    keys: ['KeyR'],
    action: (otherDeck) => ({ type: 'reloop', otherDeck }),
  },
  roll: {
    group: 'Loops',
    name: 'Roll, while held',
    keys: ['KeyT'],
    action: (otherDeck) => ({ type: 'roll', otherDeck }),
  },
  loopIn: {
    group: 'Loops',
    name: 'Loop in',
    keys: ['KeyI'],
    action: (otherDeck) => ({ type: 'loopIn', otherDeck }),
  },
  loopOut: {
    group: 'Loops',
    name: 'Loop out',
    keys: ['KeyO'],
    action: (otherDeck) => ({ type: 'loopOut', otherDeck }),
  },
  jumpBack: {
    group: 'Loops',
    name: 'Jump back',
    keys: ['Semicolon'],
    action: (otherDeck) => ({ type: 'jump', direction: -1, otherDeck }),
  },
  jumpAhead: {
    group: 'Loops',
    name: 'Jump ahead',
    keys: ['Quote'],
    action: (otherDeck) => ({ type: 'jump', direction: 1, otherDeck }),
  },
  snap: {
    group: 'Loops',
    name: 'Snap to the beat',
    keys: ['KeyP'],
    action: () => ({ type: 'snap' }),
  },
  cut: {
    group: 'Crossfader',
    name: 'Cut, while held',
    keys: ['KeyD', 'KeyF'],
    action: () => ({ type: 'cut' }),
  },
  faderMode: {
    group: 'Crossfader',
    name: 'Rest open or closed',
    keys: ['KeyG'],
    action: () => ({ type: 'toggleFaderMode' }),
  },
  glideA: {
    group: 'Crossfader',
    name: 'Toward A, while held',
    keys: ['KeyZ'],
    action: () => ({ type: 'glide', direction: -1 }),
  },
  glideB: {
    group: 'Crossfader',
    name: 'Toward B, while held',
    keys: ['KeyX'],
    action: () => ({ type: 'glide', direction: 1 }),
  },
  centre: {
    group: 'Crossfader',
    name: 'To the centre',
    keys: ['KeyC'],
    action: () => ({ type: 'centre' }),
  },
  killLow: {
    group: 'Channel',
    name: 'Kill low',
    keys: ['KeyH'],
    action: (otherDeck) => ({ type: 'kill', band: 'low', otherDeck }),
  },
  killMid: {
    group: 'Channel',
    name: 'Kill mid',
    keys: ['KeyJ'],
    action: (otherDeck) => ({ type: 'kill', band: 'mid', otherDeck }),
  },
  killHigh: {
    group: 'Channel',
    name: 'Kill high',
    keys: ['KeyK'],
    action: (otherDeck) => ({ type: 'kill', band: 'high', otherDeck }),
  },
  phonesCue: {
    group: 'Channel',
    name: 'In the headphones',
    keys: [],
    action: (otherDeck) => ({ type: 'phonesCue', otherDeck }),
  },
  filterLow: {
    group: 'Channel',
    name: 'Filter toward low pass',
    keys: ['KeyN'],
    action: (otherDeck) => ({ type: 'sweep', direction: -1, otherDeck }),
  },
  filterHigh: {
    group: 'Channel',
    name: 'Filter toward high pass',
    keys: ['KeyM'],
    action: (otherDeck) => ({ type: 'sweep', direction: 1, otherDeck }),
  },
  faderUp: {
    group: 'Channel',
    name: 'Fader up',
    keys: ['PageUp'],
    action: (otherDeck) => ({ type: 'level', direction: 1, otherDeck }),
  },
  faderDown: {
    group: 'Channel',
    name: 'Fader down',
    keys: ['PageDown'],
    action: (otherDeck) => ({ type: 'level', direction: -1, otherDeck }),
  },
  fx1: {
    group: 'Channel',
    name: 'Effect unit 1',
    keys: ['Comma'],
    action: () => ({ type: 'fx', unit: 0 }),
  },
  fx2: {
    group: 'Channel',
    name: 'Effect unit 2',
    keys: ['Period'],
    action: () => ({ type: 'fx', unit: 1 }),
  },
  bendDown: {
    group: 'Tempo',
    name: 'Bend down, while held',
    keys: ['BracketLeft'],
    action: (otherDeck) => ({ type: 'bend', direction: -1, otherDeck }),
  },
  bendUp: {
    group: 'Tempo',
    name: 'Bend up, while held',
    keys: ['BracketRight'],
    action: (otherDeck) => ({ type: 'bend', direction: 1, otherDeck }),
  },
  pitchDown: {
    group: 'Tempo',
    name: 'Pitch down',
    keys: ['Minus'],
    action: (otherDeck) => ({ type: 'pitch', direction: -1, otherDeck }),
  },
  pitchUp: {
    group: 'Tempo',
    name: 'Pitch up',
    keys: ['Equal'],
    action: (otherDeck) => ({ type: 'pitch', direction: 1, otherDeck }),
  },
  library: {
    group: 'Screen',
    name: 'Library',
    keys: ['KeyL'],
    action: () => ({ type: 'library' }),
  },
  help: {
    group: 'Screen',
    name: 'These keys',
    keys: ['Slash'],
    action: () => ({ type: 'help' }),
  },
} satisfies Record<string, Command>;

export type CommandId = keyof typeof COMMANDS;
export const COMMAND_IDS = Object.keys(COMMANDS) as CommandId[];
export type Bindings = Readonly<Record<CommandId, readonly string[]>>;

export const DEFAULT_BINDINGS = Object.fromEntries(
  COMMAND_IDS.map((id) => [id, COMMANDS[id].keys]),
) as Bindings;

/** The action of a key. Escape always lets go of everything. */
export function resolveKey(
  code: string,
  shift: boolean,
  bindings: Bindings = DEFAULT_BINDINGS,
): PerformanceAction | null {
  if (code === 'Escape') return { type: 'releaseAll' };
  const id = COMMAND_IDS.find((command) => bindings[command].includes(code));
  return id ? COMMANDS[id].action(shift) : null;
}

/** Keys the rest of the screen cannot do without. */
export function canBind(code: string): boolean {
  return (
    code !== '' && !/^(Escape|Tab|Enter|NumpadEnter|(Shift|Control|Alt|Meta).*|.*Lock)$/.test(code)
  );
}

/** Gives a key to a command, in place of `old` if that is one of its keys. No other one keeps it. */
export function bind(bindings: Bindings, id: CommandId, code: string, old?: string): Bindings {
  const next = Object.fromEntries(
    COMMAND_IDS.map((command) => [command, bindings[command].filter((key) => key !== code)]),
  ) as Record<CommandId, string[]>;
  const at = old === undefined ? -1 : next[id].indexOf(old);
  if (at >= 0) next[id].splice(at, 1, code);
  else next[id].push(code);
  return next;
}

export function unbind(bindings: Bindings, id: CommandId, code: string): Bindings {
  return { ...bindings, [id]: bindings[id].filter((key) => key !== code) };
}

const NAMES: Record<string, string> = {
  Space: 'Space',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
};

/** What is printed on the key: by the keyboard layout if that is known, or as on a US keyboard. */
export function keyName(code: string, layout: ReadonlyMap<string, string> = new Map()): string {
  const printed = layout.get(code);
  if (printed !== undefined && printed.trim() !== '') {
    const upper = printed.toUpperCase();
    return upper.length === printed.length ? upper : printed;
  }
  return NAMES[code] ?? code.replace(/^(Key|Digit)/, '').replace(/^Numpad/, 'Num ');
}

/**
 * True if Shift is held. With Num Lock on, Windows hides it from the number pad: the key then gives
 * its arrow in place of its digit.
 */
export function shiftHeld(event: KeyboardEvent): boolean {
  return (
    event.shiftKey ||
    (/^Numpad\d$/.test(event.code) && /^[A-Z]/.test(event.key) && event.getModifierState('NumLock'))
  );
}

/** True when the key press belongs to a text field and must not trigger performance actions. */
export function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement) {
    return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset'].includes(target.type);
  }
  return false;
}

/**
 * True when a control reached with Tab needs this arrow or paging key itself. After a mouse drag controls do
 * not keep focus (see `usePerformanceKeys`), so the arrows stay live keys while mixing.
 */
export function controlUsesArrow(
  { code, key }: { code: string; key: string },
  target: EventTarget | null,
): boolean {
  // The number pad has them too, by name only, while Num Lock is off.
  return (
    [code, key].some((name) => /^(Arrow|Home|End|Page)/.test(name)) &&
    target instanceof Element &&
    target.closest('[role="slider"], [role="radio"]') !== null
  );
}
