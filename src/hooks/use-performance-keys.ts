import { useEffect } from 'react';
import { toast } from 'sonner';
import { engine, errorMessage } from '@/lib/engine/client';
import { glide } from '@/lib/performance/crossfader';
import { sweepFilter } from '@/lib/performance/filter';
import {
  controlUsesArrow,
  isTextEntry,
  resolveKey,
  type PerformanceAction,
} from '@/lib/performance/keymap';
import { heldPitch } from '@/lib/performance/pitch';
import { clearHotCue, pressCue, pressHotCue, releaseCue, releaseCues } from '@/stores/cues';
import { deckSnapshot, useEngineStore } from '@/stores/engine';
import {
  beatJump,
  loopIn,
  loopOut,
  pressRoll,
  releaseRoll,
  releaseRolls,
  reloop,
  resizeLoop,
  toggleLoop,
} from '@/stores/loops';
import { toggleFx } from '@/stores/fx';
import { useKeysStore } from '@/stores/keys';
import { useLibraryStore } from '@/stores/library';
import { glideDirection, usePerformanceStore } from '@/stores/performance';
import { deckPitch, setPitchPercent } from '@/stores/pitch';
import { brake, spinback, toggleReverse } from '@/stores/motor';
import { useSnapStore } from '@/stores/snap';
import { toggleSync } from '@/stores/sync';
import { faderLevel, filterPosition, setFader, setFilter, toggleKill } from '@/stores/tone';

function deckCount(): number {
  return useEngineStore.getState().appInfo?.deckCount ?? 0;
}

/** The focused deck, or the other one while Shift is held. */
function targetDeck(otherDeck: boolean): number {
  const count = deckCount();
  const focus = usePerformanceStore.getState().focusDeck;
  return otherDeck && count > 1 ? (focus + 1) % count : focus;
}

/** Full channel fader travel in seconds while an arrow key is held. */
const FADER_TRAVEL_S = 0.7;
/** Channel fader move for a tap. */
const FADER_STEP = 0.02;

function playPause(otherDeck: boolean) {
  if (deckCount() === 0) return;
  const deck = targetDeck(otherDeck);
  const snapshot = deckSnapshot(deck);
  if (!snapshot || snapshot.trackId === 0) return;
  // While a cue is held, play keeps the deck going.
  const stop = snapshot.playing && !snapshot.previewing;
  const action = stop ? engine.pause(deck) : engine.play(deck);
  action.catch((error: unknown) => {
    toast.error('The engine did not respond', { description: errorMessage(error) });
  });
}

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
    const store = usePerformanceStore;
    let frame = 0;
    let lastFrame = 0;

    // One loop moves everything a held key is moving: crossfader, filters, pitch and faders.
    const holdLoop = (now: number) => {
      const direction = glideDirection(store.getState());
      const { heldSweeps: sweeps, heldFaders: faders } = store.getState();
      if (direction === 0 && sweeps.length === 0 && faders.length === 0) {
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
      for (const { fader, direction: toward, deck, origin, since } of faders) {
        if (fader === 'pitch') {
          setPitchPercent(deck, heldPitch(origin, toward, now - since, deckPitch(deck).range));
        } else {
          const level = faderLevel(deck) + (toward * elapsed) / (FADER_TRAVEL_S * 1000);
          setFader(deck, Math.min(1, Math.max(0, level)));
        }
      }
      frame = requestAnimationFrame(holdLoop);
    };
    const startHoldLoop = () => {
      if (frame !== 0) return;
      lastFrame = 0;
      frame = requestAnimationFrame(holdLoop);
    };

    const releaseEverything = () => {
      store.getState().releaseAll();
      releaseCues();
      releaseRolls();
    };

    const resolve = (event: KeyboardEvent) =>
      resolveKey(event.code, event.shiftKey, useKeysStore.getState().bindings);

    const perform = (action: PerformanceAction, code: string) => {
      const state = store.getState();
      switch (action.type) {
        case 'playPause':
          playPause(action.otherDeck);
          break;
        case 'cue':
          pressCue(targetDeck(action.otherDeck), code);
          break;
        case 'hotCue':
          pressHotCue(targetDeck(action.otherDeck), action.slot, code);
          break;
        case 'sync':
          toggleSync(targetDeck(action.otherDeck));
          break;
        case 'reverse':
          toggleReverse(targetDeck(action.otherDeck));
          break;
        case 'brake':
          brake(targetDeck(action.otherDeck));
          break;
        case 'spinback':
          spinback(targetDeck(action.otherDeck));
          break;
        case 'loop':
          toggleLoop(targetDeck(action.otherDeck));
          break;
        case 'loopSize':
          resizeLoop(targetDeck(action.otherDeck), action.direction);
          break;
        case 'reloop':
          reloop(targetDeck(action.otherDeck));
          break;
        case 'roll':
          pressRoll(targetDeck(action.otherDeck), code);
          break;
        case 'loopIn':
          loopIn(targetDeck(action.otherDeck));
          break;
        case 'loopOut':
          loopOut(targetDeck(action.otherDeck));
          break;
        case 'jump':
          beatJump(targetDeck(action.otherDeck), action.direction);
          break;
        case 'cut':
          state.pressCut(code);
          break;
        case 'snap':
          useSnapStore.getState().toggle();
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
        case 'fx':
          toggleFx(action.unit);
          break;
        case 'bend':
          state.pressBend(code, action.direction, targetDeck(action.otherDeck));
          break;
        case 'pitch':
        case 'level': {
          const deck = targetDeck(action.otherDeck);
          const { direction, type: fader } = action;
          const origin = fader === 'pitch' ? deckPitch(deck).percent : faderLevel(deck);
          state.pressFader({ code, fader, direction, deck, origin, since: performance.now() });
          // The first step happens now: a quick tap can end before the next frame.
          if (fader === 'pitch') {
            setPitchPercent(deck, heldPitch(origin, direction, 0, deckPitch(deck).range));
          } else {
            setFader(deck, Math.min(1, Math.max(0, origin + direction * FADER_STEP)));
          }
          startHoldLoop();
          break;
        }
        case 'centre':
          state.moveRest(0);
          break;
        case 'swapFocus': {
          const count = deckCount();
          if (count > 1) state.setFocus((state.focusDeck + 1) % count);
          break;
        }
        case 'library':
          useLibraryStore.getState().toggle();
          break;
        case 'help':
          releaseEverything();
          useKeysStore.getState().setOpen(true);
          break;
        case 'releaseAll':
          releaseEverything();
          break;
      }
    };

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
      perform(action, event.code);
    };

    const onKeyUp = (event: KeyboardEvent) => {
      const action = resolve(event);
      if (!action) return;
      if (!belongsElsewhere(event.target) && !controlUsesArrow(event.code, event.target)) {
        event.preventDefault();
      }
      const state = store.getState();
      if (action.type === 'cue' || action.type === 'hotCue') releaseCue(event.code);
      if (action.type === 'roll') releaseRoll(event.code);
      if (action.type === 'cut') state.releaseCut(event.code);
      if (action.type === 'glide') state.releaseGlide(event.code);
      if (action.type === 'sweep') state.releaseSweep(event.code);
      if (action.type === 'bend') state.releaseBend(event.code);
      if (action.type === 'pitch' || action.type === 'level') state.releaseFader(event.code);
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
    window.addEventListener('blur', releaseEverything);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseEverything);
      window.removeEventListener('pointerup', onPointerUp);
      if (frame !== 0) cancelAnimationFrame(frame);
      releaseEverything();
    };
  }, []);
}
