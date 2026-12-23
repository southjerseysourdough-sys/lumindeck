import { useEffect } from 'react';
import { controlUsesArrow, isTextEntry, resolveKey } from '@/lib/performance/keymap';
import {
  press,
  release,
  releaseEverything,
  releaseKeys,
  targetDeck,
} from '@/lib/performance/perform';
import { clearHotCue } from '@/stores/cues';
import { useKeysStore } from '@/stores/keys';

function belongsElsewhere(target: EventTarget | null): boolean {
  return (
    isTextEntry(target) ||
    (target instanceof Element && target.closest('dialog, [role="dialog"], [role="menu"]') !== null)
  );
}

/**
 * Global performance keys from docs/performance-ui.md. Keys are matched by physical position,
 * auto-repeat is ignored, and everything held is released when the window loses focus. Space is
 * reserved for play/pause, so it never activates a focused button (Enter still does). Keys typed
 * in a dialog or menu belong to that.
 */
export function usePerformanceKeys(): void {
  useEffect(() => {
    const resolve = (event: KeyboardEvent) =>
      resolveKey(event.code, event.shiftKey, useKeysStore.getState().bindings);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.metaKey || belongsElsewhere(event.target)) return;
      const action = resolve(event);
      if (event.ctrlKey) {
        if (action?.type !== 'hotCue') return;
        event.preventDefault();
        if (!event.repeat) clearHotCue(targetDeck(action.otherDeck), action.slot);
        return;
      }
      if (!action || controlUsesArrow(event.code, event.target)) return;
      event.preventDefault();
      if (event.repeat) return;
      press(action, event.code);
    };

    const onKeyUp = (event: KeyboardEvent) => {
      const action = resolve(event);
      if (!action) return;
      if (!belongsElsewhere(event.target) && !controlUsesArrow(event.code, event.target)) {
        event.preventDefault();
      }
      release(event.code);
    };

    // A mouse move is over when the button comes up: give the keyboard back to the live keys.
    // Controls reached with Tab keep their focus, and so does the track list, to browse on.
    const onPointerUp = () => {
      const focused = document.activeElement;
      if (
        focused instanceof HTMLElement &&
        focused.matches('main :is([role], button):not([data-keeps-focus])')
      ) {
        focused.blur();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseKeys);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseKeys);
      window.removeEventListener('pointerup', onPointerUp);
      releaseEverything();
    };
  }, []);
}
