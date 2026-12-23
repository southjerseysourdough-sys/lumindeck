import { toast } from 'sonner';
import { create } from 'zustand';
import { engine, errorMessage } from '@/lib/engine/client';
import { countFrames, type FrameCount } from '@/lib/engine/frames';
import type { EngineStats, FxKind, MixerControl } from '@/lib/engine/types';
import { MASTER_MIN_DB } from '@/lib/library/played';
import { useEngineStore } from '@/stores/engine';

export const STRESS_S = 30;
const DECKS = [0, 1];
/** The effects that take the most work, one for each unit. */
const HEAVY: FxKind[] = ['reverb', 'phaser'];
/** The first moment, with everything starting at once, is not what a set is like. */
const SETTLE_MS = 1500;
const TICK_MS = 250;

export interface StressResult {
  stats: EngineStats;
  /** `null` if the window was hidden, as nothing is drawn then. */
  frames: FrameCount | null;
}

interface StressState {
  /** Seconds to go, while it runs. */
  left: number | null;
  result: StressResult | null;
}

export const useStressStore = create<StressState>()(() => ({ left: null, result: null }));

/** Why the test cannot start now, if so. */
export function stressBlocker({
  decks,
  recording,
}: Pick<ReturnType<typeof useEngineStore.getState>, 'decks' | 'recording'>): string | null {
  if (DECKS.some((deck) => (decks[deck]?.trackId ?? 0) === 0)) return 'Load a track on both decks.';
  if (DECKS.some((deck) => decks[deck]?.playing)) return 'Stop both decks first.';
  if (recording) return 'Stop the recording first.';
  return null;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let stopped = false;

export function stopStressTest(): void {
  stopped = true;
}

async function begin(): Promise<void> {
  // First of all, so that nothing of this is heard.
  await engine.setMixer({ type: 'master', db: MASTER_MIN_DB });
  for (const [unit, kind] of HEAVY.entries()) {
    const changes: MixerControl[] = [
      { type: 'fxKind', unit, kind },
      { type: 'fxAmount', unit, amount: 0.5 },
      ...DECKS.map((deck) => ({ type: 'fxDeck', unit, deck, on: true }) as const),
      { type: 'fxOn', unit, on: true },
    ];
    for (const change of changes) await engine.setMixer(change);
  }
  for (const deck of DECKS) {
    await engine.reverse(deck, false);
    // Key lock only has work to do when the key would be another one.
    await engine.setKeyLock(deck, true);
    await engine.setKeyShift(deck, 1);
    await engine.seek(deck, 0);
    await engine.play(deck);
  }
}

/** What puts everything back. Read before the test changes anything. */
function restorer(): () => Promise<void> {
  const { decks, mixer } = useEngineStore.getState();
  const steps: (() => Promise<unknown>)[] = [];
  for (const deck of DECKS) {
    const d = decks[deck];
    if (!d) continue;
    steps.push(
      () => engine.pause(deck),
      () => engine.reverse(deck, d.reverse),
      () => engine.setKeyLock(deck, d.keyLock),
      () => engine.setKeyShift(deck, d.keyShift),
      () => engine.seek(deck, d.position / Math.max(d.sampleRate, 1)),
    );
  }
  const changes: MixerControl[] = (mixer?.fx ?? []).flatMap((fx, unit) => [
    { type: 'fxOn', unit, on: fx.on },
    { type: 'fxKind', unit, kind: fx.kind },
    { type: 'fxBeats', unit, beats: fx.beats },
    { type: 'fxAmount', unit, amount: fx.amount },
    // The engine has room for more decks than the app shows.
    ...DECKS.map((deck) => ({ type: 'fxDeck', unit, deck, on: fx.decks[deck] ?? false }) as const),
  ]);
  for (const change of changes) steps.push(() => engine.setMixer(change));
  return async () => {
    let failure: unknown = null;
    for (const step of steps) {
      await step().catch((error: unknown) => {
        failure ??= error;
      });
    }
    // The records and the last echoes have to stand still before the sound comes back.
    await wait(SETTLE_MS);
    await engine.setMixer({ type: 'master', db: mixer?.masterDb ?? 0 }).catch((error: unknown) => {
      failure ??= error;
    });
    if (failure !== null) {
      toast.error('Not every setting could be put back', { description: errorMessage(failure) });
    }
  };
}

/** A track that ran out starts again: an empty deck has nothing to do. */
function keepPlaying(): void {
  for (const deck of DECKS) {
    if (useEngineStore.getState().decks[deck]?.playing) continue;
    void engine
      .seek(deck, 0)
      .then(() => engine.play(deck))
      .catch(() => undefined);
  }
}

async function measure(): Promise<StressResult | null> {
  await engine.resetStats();
  const times: number[] = [];
  let hidden = document.hidden;
  let frame = requestAnimationFrame(function draw(now) {
    times.push(now);
    frame = requestAnimationFrame(draw);
  });
  const end = performance.now() + STRESS_S * 1000;
  for (let left = STRESS_S * 1000; left > 0 && !stopped; left = end - performance.now()) {
    useStressStore.setState({ left: Math.ceil(left / 1000) });
    await wait(Math.min(TICK_MS, left));
    hidden ||= document.hidden;
    keepPlaying();
  }
  cancelAnimationFrame(frame);
  const { stats } = useEngineStore.getState();
  return stopped || !stats ? null : { stats, frames: hidden ? null : countFrames(times) };
}

/**
 * Both decks play with key lock and both effects on both of them, without a sound, while the engine
 * and the screen are watched. Then everything is as it was.
 */
export async function runStressTest(): Promise<void> {
  const state = useEngineStore.getState();
  if (useStressStore.getState().left !== null || stressBlocker(state) !== null) return;
  stopped = false;
  useStressStore.setState({ left: STRESS_S, result: null });
  const restore = restorer();
  let result: StressResult | null = null;
  try {
    await begin();
    await wait(SETTLE_MS);
    result = await measure();
  } catch (error) {
    toast.error('The stress test stopped', { description: errorMessage(error) });
  }
  await restore();
  useStressStore.setState({ left: null, result });
}
