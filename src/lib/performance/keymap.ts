import type { EqBand } from '@/lib/engine/types';

/** Actions the performance keys trigger. See docs/performance-ui.md section 3. */
export type PerformanceAction =
  | { type: 'playPause'; otherDeck: boolean }
  | { type: 'cut' }
  | { type: 'toggleFaderMode' }
  | { type: 'glide'; direction: -1 | 1 }
  | { type: 'centre' }
  | { type: 'kill'; band: EqBand; otherDeck: boolean }
  | { type: 'sweep'; direction: -1 | 1; otherDeck: boolean }
  | { type: 'swapFocus' }
  | { type: 'releaseAll' };

/** Keys that act only while held; their keyup ends the action. */
export const HELD_ACTIONS = new Set<PerformanceAction['type']>(['cut', 'glide', 'sweep']);

/**
 * Maps a physical key (`KeyboardEvent.code`, so AZERTY and other layouts keep the same
 * positions) to an action. Shift selects the other deck for deck actions.
 */
export function resolveKey(code: string, shift: boolean): PerformanceAction | null {
  switch (code) {
    case 'Space':
      return { type: 'playPause', otherDeck: shift };
    case 'KeyD':
    case 'KeyF':
      return { type: 'cut' };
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
