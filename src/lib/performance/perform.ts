import { toast } from 'sonner';
import { engine, errorMessage } from '@/lib/engine/client';
import { glide } from '@/lib/performance/crossfader';
import { sweepFilter } from '@/lib/performance/filter';
import type { PerformanceAction } from '@/lib/performance/keymap';
import { heldPitch } from '@/lib/performance/pitch';
import { pressCue, pressHotCue, releaseCue, releaseCues, useCuesStore } from '@/stores/cues';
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
  useLoopsStore,
} from '@/stores/loops';
import { toggleFx } from '@/stores/fx';
import { useSettingsStore } from '@/stores/settings';
import { useLibraryStore } from '@/stores/library';
import { glideDirection, usePerformanceStore } from '@/stores/performance';
import { deckPitch, setPitchPercent } from '@/stores/pitch';
import { brake, spinback, toggleReverse } from '@/stores/motor';
import { useSnapStore } from '@/stores/snap';
import { toggleSync } from '@/stores/sync';
import {
  faderLevel,
  filterPosition,
  setFader,
  setFilter,
  toggleKeyLock,
  toggleKill,
  togglePhonesCue,
} from '@/stores/tone';

const store = usePerformanceStore;

function deckCount(): number {
  return useEngineStore.getState().appInfo?.deckCount ?? 0;
}

/** The focused deck, or the other one while Shift is held. */
export function targetDeck(otherDeck: boolean): number {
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

/** Lets go of everything that is held. */
export const releaseEverything = () => {
  store.getState().releaseAll();
  releaseCues();
  releaseRolls();
};

/** What a controller holds starts with this. It goes on while another window has the keyboard. */
export const CONTROLLER = 'midi:';

/** Lets go of everything but what a controller holds: nothing tells of keys any more. */
export function releaseKeys(): void {
  const state = store.getState();
  const held = [
    ...state.heldCuts,
    ...[
      state.heldGlides,
      state.heldSweeps,
      state.heldBends,
      state.heldScratches,
      state.heldFaders,
    ].flatMap((list) => list.map(({ code }) => code)),
    ...useCuesStore.getState().held.map(({ code }) => code),
    ...useLoopsStore.getState().rolls.map(({ code }) => code),
  ];
  for (const code of new Set(held)) if (!code.startsWith(CONTROLLER)) release(code);
  if (state.grabbedDeck !== null) state.letGo();
}

/** Does what a key or a button of a controller is for. `code` names it, for `release`. */
export const press = (action: PerformanceAction, code: string) => {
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
    case 'scratch': {
      const deck = targetDeck(action.otherDeck);
      if ((deckSnapshot(deck)?.trackId ?? 0) !== 0) {
        state.pressScratch(code, action.direction, deck);
      }
      break;
    }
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
    case 'keyLock':
      toggleKeyLock(targetDeck(action.otherDeck));
      break;
    case 'phonesCue':
      togglePhonesCue(targetDeck(action.otherDeck));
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
      releaseKeys();
      useSettingsStore.getState().show('keys');
      break;
    case 'releaseAll':
      releaseEverything();
      break;
  }
};

/** A key or button comes up. Whatever it held is let go; others did nothing that lasts. */
export function release(code: string): void {
  const state = store.getState();
  releaseCue(code);
  releaseRoll(code);
  if (state.heldCuts.includes(code)) state.releaseCut(code);
  if (state.heldGlides.some((held) => held.code === code)) state.releaseGlide(code);
  if (state.heldSweeps.some((held) => held.code === code)) state.releaseSweep(code);
  if (state.heldBends.some((held) => held.code === code)) state.releaseBend(code);
  if (state.heldScratches.some((held) => held.code === code)) state.releaseScratch(code);
  if (state.heldFaders.some((held) => held.code === code)) state.releaseFader(code);
}
