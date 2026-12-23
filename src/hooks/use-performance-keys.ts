import { useEffect } from 'react';
import { controlUsesArrow, isTextEntry, resolveKey, shiftHeld } from '@/lib/performance/keymap';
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
      resolveKey(event.code, shiftHeld(event), useKeysStore.getState().bindings);

    // The mouse is on a control, which has the focus for that long.
    let pulling = false;
    const usedThere = (event: KeyboardEvent) => !pulling && controlUsesArrow(event, event.target);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.metaKey || belongsElsewhere(event.target)) return;
      const action = resolve(event);
      if (event.ctrlKey) {
        if (action?.type !== 'hotCue') return;
        event.preventDefault();
        if (!event.repeat) clearHotCue(targetDeck(action.otherDeck), action.slot);
        return;
      }
      if (!action || usedThere(event)) return;
      event.preventDefault();
      if (event.repeat) return;
      press(action, event.code);
    };

    const onKeyUp = (event: KeyboardEvent) => {
      const action = resolve(event);
      if (!action) return;
      if (!belongsElsewhere(event.target) && !usedThere(event)) {
        event.preventDefault();
      }
      release(event.code);
    };

    // One hand on a fader and the other on the arrows: they go on scratching, and leave the fader
    // to the mouse.
    const onKeyDownFirst = (event: KeyboardEvent) => {
      if (!pulling || belongsElsewhere(event.target)) return;
      if (!controlUsesArrow(event, event.target)) return;
      event.stopPropagation();
      onKeyDown(event);
    };
    const onPointerDown = () => {
      pulling = true;
    };

    const onBlur = () => {
      pulling = false;
      releaseKeys();
    };

    // A mouse move is over when the button comes up: give the keyboard back to the live keys.
    // Controls reached with Tab keep their focus, and so does the track list, to browse on.
    const onPointerUp = () => {
      pulling = false;
      const focused = document.activeElement;
      if (
        focused instanceof HTMLElement &&
        focused.matches('main :is([role], button):not([data-keeps-focus])')
      ) {
        focused.blur();
      }
    };

    window.addEventListener('keydown', onKeyDownFirst, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointercancel', onPointerUp);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('keydown', onKeyDownFirst, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('pointerup', onPointerUp);
      releaseEverything();
    };
  }, []);
}
