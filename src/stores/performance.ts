import { useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { create } from 'zustand';
import { engine, errorMessage } from '@/lib/engine/client';
import type { MixerSnapshot } from '@/lib/engine/types';
import { effectiveCrossfader, type FaderMode } from '@/lib/performance/crossfader';
import { BEND } from '@/lib/performance/pitch';
import { useEngineStore } from '@/stores/engine';

/** A key moving a fader. The deck and starting point are fixed when the key goes down. */
export interface HeldFader {
  code: string;
  fader: 'pitch' | 'level';
  direction: -1 | 1;
  deck: number;
  origin: number;
  since: number;
}

/**
 * Live performance state shared by the keyboard, the mouse and the mixer: which deck the keys act
 * on, the crossfader resting position and fader mode, and which cut and glide keys are held.
 * See docs/performance-ui.md.
 */
interface PerformanceState {
  focusDeck: number;
  faderMode: FaderMode;
  /** Crossfader resting position, -1 (A) to 1 (B). */
  rest: number;
  /** False until the resting position has been taken from the engine's first mixer snapshot. */
  synced: boolean;
  /** Physical key codes currently holding a cut. */
  heldCuts: string[];
  /** Held glide keys, most recent last. */
  heldGlides: { code: string; direction: -1 | 1 }[];
  /** Held filter sweep keys. The deck is fixed when the key goes down. */
  heldSweeps: { code: string; direction: -1 | 1; deck: number }[];
  /** What is nudging a deck: held keys, the wheel or a hand on the platter. Most recent last. */
  heldBends: { code: string; direction: -1 | 1; deck: number; amount: number }[];
  /** Held scratch keys, most recent last. The deck is fixed when the key goes down. */
  heldScratches: { code: string; direction: -1 | 1; deck: number }[];
  /** Held pitch and channel fader keys. */
  heldFaders: HeldFader[];
  /** Deck whose record the mouse is holding, if any. */
  grabbedDeck: number | null;
  setFocus: (deck: number) => void;
  /** Moves the resting position. A manual move means mixing, so the fader mode becomes open. */
  moveRest: (position: number) => void;
  toggleFaderMode: () => void;
  pressCut: (code: string) => void;
  releaseCut: (code: string) => void;
  pressGlide: (code: string, direction: -1 | 1) => void;
  releaseGlide: (code: string) => void;
  pressSweep: (code: string, direction: -1 | 1, deck: number) => void;
  releaseSweep: (code: string) => void;
  /** `amount` is the share the speed changes by. */
  pressBend: (code: string, direction: -1 | 1, deck: number, amount?: number) => void;
  releaseBend: (code: string) => void;
  pressScratch: (code: string, direction: -1 | 1, deck: number) => void;
  releaseScratch: (code: string) => void;
  pressFader: (fader: HeldFader) => void;
  releaseFader: (code: string) => void;
  /** The mouse lands on a deck's record; that deck takes focus. */
  grab: (deck: number) => void;
  letGo: () => void;
  /** Lets go of every held key and the record: Esc, window blur. */
  releaseAll: () => void;
}

const clamp = (value: number) => Math.min(1, Math.max(-1, value));

export const usePerformanceStore = create<PerformanceState>()((set) => ({
  focusDeck: 0,
  faderMode: 'open',
  rest: 0,
  synced: false,
  heldCuts: [],
  heldGlides: [],
  heldSweeps: [],
  heldBends: [],
  heldScratches: [],
  heldFaders: [],
  grabbedDeck: null,
  setFocus: (focusDeck) => {
    // Every click on a deck lands here; most of them change nothing.
    set((s) => (s.focusDeck === focusDeck ? s : { focusDeck }));
  },
  moveRest: (position) => {
    set({ rest: clamp(position), faderMode: 'open' });
  },
  toggleFaderMode: () => {
    set((s) => ({ faderMode: s.faderMode === 'open' ? 'closed' : 'open' }));
  },
  pressCut: (code) => {
    set((s) => (s.heldCuts.includes(code) ? s : { heldCuts: [...s.heldCuts, code] }));
  },
  releaseCut: (code) => {
    set((s) => ({ heldCuts: s.heldCuts.filter((c) => c !== code) }));
  },
  pressGlide: (code, direction) => {
    set((s) => ({
      heldGlides: [...s.heldGlides.filter((g) => g.code !== code), { code, direction }],
    }));
  },
  releaseGlide: (code) => {
    set((s) => ({ heldGlides: s.heldGlides.filter((g) => g.code !== code) }));
  },
  pressSweep: (code, direction, deck) => {
    set((s) => ({
      heldSweeps: [...s.heldSweeps.filter((h) => h.code !== code), { code, direction, deck }],
    }));
  },
  releaseSweep: (code) => {
    set((s) => ({ heldSweeps: s.heldSweeps.filter((h) => h.code !== code) }));
  },
  pressBend: (code, direction, deck, amount = BEND) => {
    set((s) => ({
      heldBends: [...s.heldBends.filter((b) => b.code !== code), { code, direction, deck, amount }],
    }));
  },
  releaseBend: (code) => {
    set((s) => ({ heldBends: s.heldBends.filter((b) => b.code !== code) }));
  },
  pressScratch: (code, direction, deck) => {
    // The mouse has the record already.
    set((s) =>
      s.grabbedDeck === deck
        ? s
        : {
            heldScratches: [
              ...s.heldScratches.filter((h) => h.code !== code),
              { code, direction, deck },
            ],
          },
    );
  },
  releaseScratch: (code) => {
    set((s) => ({ heldScratches: s.heldScratches.filter((h) => h.code !== code) }));
  },
  pressFader: (fader) => {
    set((s) => ({ heldFaders: [...s.heldFaders.filter((f) => f.code !== fader.code), fader] }));
  },
  releaseFader: (code) => {
    set((s) => ({ heldFaders: s.heldFaders.filter((f) => f.code !== code) }));
  },
  grab: (deck) => {
    set((s) => ({
      grabbedDeck: deck,
      focusDeck: deck,
      heldScratches: s.heldScratches.filter((h) => h.deck !== deck),
    }));
  },
  letGo: () => {
    set({ grabbedDeck: null });
  },
  releaseAll: () => {
    set({
      heldCuts: [],
      heldGlides: [],
      heldSweeps: [],
      heldBends: [],
      heldScratches: [],
      heldFaders: [],
      grabbedDeck: null,
    });
  },
}));

/** Direction of the most recently pressed glide key that is still held, or 0. */
export function glideDirection(state: Pick<PerformanceState, 'heldGlides'>): -1 | 0 | 1 {
  return state.heldGlides.at(-1)?.direction ?? 0;
}

/** Crossfader position the engine should have right now. */
export function crossfaderTarget(
  state: Pick<PerformanceState, 'rest' | 'faderMode' | 'heldCuts' | 'focusDeck'>,
  mixer: MixerSnapshot,
): number {
  return effectiveCrossfader({
    rest: state.rest,
    mode: state.faderMode,
    cut: state.heldCuts.length > 0,
    focusSide: mixer.channels[state.focusDeck]?.side ?? 'thru',
  });
}

function subscribeToBoth(onChange: () => void): () => void {
  const stopEngine = useEngineStore.subscribe(onChange);
  const stopPerformance = usePerformanceStore.subscribe(onChange);
  return () => {
    stopEngine();
    stopPerformance();
  };
}

function drawnCrossfader(): number | null {
  const mixer = useEngineStore.getState().mixer;
  const state = usePerformanceStore.getState();
  return mixer && state.synced ? crossfaderTarget(state, mixer) : null;
}

/**
 * The crossfader position to draw, following cuts and glides as they happen. Renders only when the
 * number changes: engine updates arrive 60 times a second, and rendering the mixer for each would
 * hold up the mouse.
 */
export function useCrossfaderPosition(): number | null {
  return useSyncExternalStore(subscribeToBoth, drawnCrossfader);
}

/**
 * Sends every change of the target crossfader position to the engine, in order and without
 * coalescing, so even the shortest cut tap reaches the audio. Returns a stop function.
 */
export function startCrossfaderSync(
  send: (position: number) => Promise<unknown> = (position) =>
    engine.setMixer({ type: 'crossfader', position }),
): () => void {
  let lastSent: number | null = null;
  let warned = false;
  const update = () => {
    const mixer = useEngineStore.getState().mixer;
    if (!mixer) return;
    const state = usePerformanceStore.getState();
    if (!state.synced) {
      lastSent = mixer.crossfader;
      usePerformanceStore.setState({ rest: mixer.crossfader, synced: true });
      return;
    }
    const target = crossfaderTarget(state, mixer);
    if (target === lastSent) return;
    lastSent = target;
    send(target).catch((error: unknown) => {
      lastSent = null;
      if (warned) return;
      warned = true;
      toast.error('Could not move the crossfader', { description: errorMessage(error) });
    });
  };
  const stopEngine = useEngineStore.subscribe(update);
  const stopPerformance = usePerformanceStore.subscribe(update);
  update();
  return () => {
    stopEngine();
    stopPerformance();
  };
}

/** Motor multiplier for a deck right now: the latest nudge still held decides. */
export function bendRatio(state: Pick<PerformanceState, 'heldBends'>, deck: number): number {
  const held = state.heldBends.filter((b) => b.deck === deck).at(-1);
  return held ? 1 + held.direction * held.amount : 1;
}

/** Sends every start and end of a nudge to the engine, in order. Returns a stop function. */
export function startBendSync(): () => void {
  const sent = new Map<number, number>();
  return usePerformanceStore.subscribe((state) => {
    for (const deck of new Set([...sent.keys(), ...state.heldBends.map((b) => b.deck)])) {
      const ratio = bendRatio(state, deck);
      if (ratio === (sent.get(deck) ?? 1)) continue;
      sent.set(deck, ratio);
      engine.bend(deck, ratio).catch((error: unknown) => {
        toast.error('Could not nudge the deck', { description: errorMessage(error) });
      });
    }
  });
}
