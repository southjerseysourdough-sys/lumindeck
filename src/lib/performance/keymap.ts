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
  | { type: 'releaseAll' };

/** Keys that act only while held; their keyup ends the action. */
export const HELD_ACTIONS = new Set<PerformanceAction['type']>([
  'cue',
  'hotCue',
  'roll',
  'cut',
  'glide',
  'sweep',
  'bend',
  'pitch',
  'level',
]);

/**
 * Maps a physical key (`KeyboardEvent.code`, so AZERTY and other layouts keep the same
 * positions) to an action. Shift selects the other deck for deck actions.
 */
export function resolveKey(code: string, shift: boolean): PerformanceAction | null {
  switch (code) {
    case 'Space':
      return { type: 'playPause', otherDeck: shift };
    case 'KeyA':
      return { type: 'cue', otherDeck: shift };
    case 'Digit1':
    case 'Digit2':
    case 'Digit3':
    case 'Digit4':
    case 'Digit5':
    case 'Digit6':
    case 'Digit7':
    case 'Digit8':
      return { type: 'hotCue', slot: Number(code.slice(-1)) - 1, otherDeck: shift };
    case 'KeyS':
      return { type: 'sync', otherDeck: shift };
    case 'KeyQ':
      return { type: 'loop', otherDeck: shift };
    case 'KeyW':
      return { type: 'loopSize', direction: -1, otherDeck: shift };
    case 'KeyE':
      return { type: 'loopSize', direction: 1, otherDeck: shift };
    case 'KeyR':
      return { type: 'reloop', otherDeck: shift };
    case 'KeyT':
      return { type: 'roll', otherDeck: shift };
    case 'KeyI':
      return { type: 'loopIn', otherDeck: shift };
    case 'KeyO':
      return { type: 'loopOut', otherDeck: shift };
    case 'ArrowLeft':
      return { type: 'jump', direction: -1, otherDeck: shift };
    case 'ArrowRight':
      return { type: 'jump', direction: 1, otherDeck: shift };
    case 'KeyD':
    case 'KeyF':
      return { type: 'cut' };
    case 'KeyY':
      return { type: 'reverse', otherDeck: shift };
    case 'KeyB':
      return { type: 'brake', otherDeck: shift };
    case 'KeyV':
      return { type: 'spinback', otherDeck: shift };
    case 'KeyP':
      return { type: 'snap' };
    case 'KeyG':
      return { type: 'toggleFaderMode' };
    case 'KeyZ':
      return { type: 'glide', direction: -1 };
    case 'KeyX':
      return { type: 'glide', direction: 1 };
    case 'KeyC':
      return { type: 'centre' };
    case 'KeyH':
      return { type: 'kill', band: 'low', otherDeck: shift };
    case 'KeyJ':
      return { type: 'kill', band: 'mid', otherDeck: shift };
    case 'KeyK':
      return { type: 'kill', band: 'high', otherDeck: shift };
    case 'KeyN':
      return { type: 'sweep', direction: -1, otherDeck: shift };
    case 'KeyM':
      return { type: 'sweep', direction: 1, otherDeck: shift };
    case 'Comma':
      return { type: 'fx', unit: 0 };
    case 'Period':
      return { type: 'fx', unit: 1 };
    case 'BracketLeft':
      return { type: 'bend', direction: -1, otherDeck: shift };
    case 'BracketRight':
      return { type: 'bend', direction: 1, otherDeck: shift };
    case 'Minus':
      return { type: 'pitch', direction: -1, otherDeck: shift };
    case 'Equal':
      return { type: 'pitch', direction: 1, otherDeck: shift };
    case 'ArrowDown':
      return { type: 'level', direction: -1, otherDeck: shift };
    case 'ArrowUp':
      return { type: 'level', direction: 1, otherDeck: shift };
    case 'KeyL':
      return { type: 'library' };
    case 'Backquote':
      return { type: 'swapFocus' };
    case 'Escape':
      return { type: 'releaseAll' };
    default:
      return null;
  }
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
 * True when a control reached with Tab needs this arrow key itself. After a mouse drag controls do
 * not keep focus (see `usePerformanceKeys`), so the arrows stay live keys while mixing.
 */
export function controlUsesArrow(code: string, target: EventTarget | null): boolean {
  return (
    code.startsWith('Arrow') &&
    target instanceof Element &&
    target.closest('[role="slider"], [role="radio"]') !== null
  );
}
