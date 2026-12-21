import { useEffect } from 'react';
import { toast } from 'sonner';
import { engine, errorMessage } from '@/lib/engine/client';
import { glide } from '@/lib/performance/crossfader';
import { isTextEntry, resolveKey, type PerformanceAction } from '@/lib/performance/keymap';
import { deckSnapshot, useEngineStore } from '@/stores/engine';
import { glideDirection, usePerformanceStore } from '@/stores/performance';

function deckCount(): number {
  return useEngineStore.getState().appInfo?.deckCount ?? 0;
}

function playPause(otherDeck: boolean) {
  const count = deckCount();
  if (count === 0) return;
  const focus = usePerformanceStore.getState().focusDeck;
  const deck = otherDeck && count > 1 ? (focus + 1) % count : focus;
  const snapshot = deckSnapshot(deck);
  if (!snapshot || snapshot.trackId === 0) return;
  const action = snapshot.playing ? engine.pause(deck) : engine.play(deck);
  action.catch((error: unknown) => {
    toast.error('The engine did not respond', { description: errorMessage(error) });
  });
}

/**
 * Global performance keys from docs/performance-ui.md. Keys are matched by physical position,
 * auto-repeat is ignored, and everything held is released when the window loses focus. Space is
 * reserved for play/pause, so it never activates a focused button (Enter still does).
 */
export function usePerformanceKeys(): void {
  useEffect(() => {
    const store = usePerformanceStore;
    let frame = 0;
    let lastFrame = 0;

    const glideLoop = (now: number) => {
      const direction = glideDirection(store.getState());
      if (direction === 0) {
        frame = 0;
        return;
      }
      const elapsed = lastFrame === 0 ? 16 : now - lastFrame;
      lastFrame = now;
      store.getState().moveRest(glide(store.getState().rest, direction, elapsed));
      frame = requestAnimationFrame(glideLoop);
    };
    const startGlide = () => {
      if (frame !== 0) return;
      lastFrame = 0;
      frame = requestAnimationFrame(glideLoop);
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
          startGlide();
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
      if (event.ctrlKey || event.altKey || event.metaKey || isTextEntry(event.target)) return;
      const action = resolveKey(event.code, event.shiftKey);
      if (!action) return;
      event.preventDefault();
      if (event.repeat) return;
      perform(action, event.code);
    };

    const onKeyUp = (event: KeyboardEvent) => {
      const action = resolveKey(event.code, event.shiftKey);
      if (!action) return;
      if (!isTextEntry(event.target)) event.preventDefault();
      const state = store.getState();
      if (action.type === 'cut') state.releaseCut(event.code);
      if (action.type === 'glide') state.releaseGlide(event.code);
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
