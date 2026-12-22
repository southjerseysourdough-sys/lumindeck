import { useEffect } from 'react';
import { toast } from 'sonner';
import { engine, errorMessage } from '@/lib/engine/client';
import { glide } from '@/lib/performance/crossfader';
import { sweepFilter } from '@/lib/performance/filter';
import { isTextEntry, resolveKey, type PerformanceAction } from '@/lib/performance/keymap';
import { deckSnapshot, useEngineStore } from '@/stores/engine';
import { glideDirection, usePerformanceStore } from '@/stores/performance';
import { filterPosition, setFilter, toggleKill } from '@/stores/tone';

function deckCount(): number {
  return useEngineStore.getState().appInfo?.deckCount ?? 0;
}

/** The focused deck, or the other one while Shift is held. */
function targetDeck(otherDeck: boolean): number {
  const count = deckCount();
  const focus = usePerformanceStore.getState().focusDeck;
  return otherDeck && count > 1 ? (focus + 1) % count : focus;
}

function playPause(otherDeck: boolean) {
  if (deckCount() === 0) return;
  const deck = targetDeck(otherDeck);
  const snapshot = deckSnapshot(deck);
  if (!snapshot || snapshot.trackId === 0) return;
  const action = snapshot.playing ? engine.pause(deck) : engine.play(deck);
  action.catch((error: unknown) => {
    toast.error('The engine did not respond', { description: errorMessage(error) });
  });
}

function belongsElsewhere(target: EventTarget | null): boolean {
  return (
    isTextEntry(target) ||
    (target instanceof Element && target.closest('dialog, [role="dialog"]') !== null)
  );
}

/**
 * Global performance keys from docs/performance-ui.md. Keys are matched by physical position,
 * auto-repeat is ignored, and everything held is released when the window loses focus. Space is
 * reserved for play/pause, so it never activates a focused button (Enter still does). Keys typed
 * in a dialog belong to the dialog.
 */
export function usePerformanceKeys(): void {
  useEffect(() => {
    const store = usePerformanceStore;
    let frame = 0;
    let lastFrame = 0;

    // One loop moves everything a held key is moving: the crossfader and the filters.
    const holdLoop = (now: number) => {
      const direction = glideDirection(store.getState());
      const sweeps = store.getState().heldSweeps;
      if (direction === 0 && sweeps.length === 0) {
        frame = 0;
        return;
      }
      const elapsed = lastFrame === 0 ? 16 : now - lastFrame;
      lastFrame = now;
      if (direction !== 0) {
        store.getState().moveRest(glide(store.getState().rest, direction, elapsed));
      }
      for (const { code, direction: toward, deck } of sweeps) {
        const position = sweepFilter(filterPosition(deck), toward, elapsed);
        setFilter(deck, position);
        // Landing on the centre ends the sweep; press again to go past it.
        if (position === 0) store.getState().releaseSweep(code);
      }
      frame = requestAnimationFrame(holdLoop);
    };
    const startHoldLoop = () => {
      if (frame !== 0) return;
      lastFrame = 0;
      frame = requestAnimationFrame(holdLoop);
    };

    const perform = (action: PerformanceAction, code: string) => {
      const state = store.getState();
      switch (action.type) {
        case 'playPause':
          playPause(action.otherDeck);
          break;
        case 'cut':
          state.pressCut(code);
          break;
        case 'toggleFaderMode':
          state.toggleFaderMode();
          break;
        case 'glide':
          state.pressGlide(code, action.direction);
          startHoldLoop();
          break;
        case 'kill':
          toggleKill(targetDeck(action.otherDeck), action.band);
          break;
        case 'sweep':
          state.pressSweep(code, action.direction, targetDeck(action.otherDeck));
          startHoldLoop();
          break;
        case 'centre':
          state.moveRest(0);
          break;
        case 'swapFocus': {
          const count = deckCount();
          if (count > 1) state.setFocus((state.focusDeck + 1) % count);
          break;
        }
        case 'releaseAll':
          state.releaseAll();
          break;
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.altKey || event.metaKey || belongsElsewhere(event.target)) return;
      const action = resolveKey(event.code, event.shiftKey);
      if (!action) return;
      event.preventDefault();
      if (event.repeat) return;
      perform(action, event.code);
    };

    const onKeyUp = (event: KeyboardEvent) => {
      const action = resolveKey(event.code, event.shiftKey);
      if (!action) return;
      if (!belongsElsewhere(event.target)) event.preventDefault();
      const state = store.getState();
      if (action.type === 'cut') state.releaseCut(event.code);
      if (action.type === 'glide') state.releaseGlide(event.code);
      if (action.type === 'sweep') state.releaseSweep(event.code);
    };

    const onBlur = () => {
      store.getState().releaseAll();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      if (frame !== 0) cancelAnimationFrame(frame);
      store.getState().releaseAll();
    };
  }, []);
}
