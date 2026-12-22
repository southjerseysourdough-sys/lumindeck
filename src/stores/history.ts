import { toast } from 'sonner';
import { create } from 'zustand';
import { engine, errorMessage } from '@/lib/engine/client';
import type { Play } from '@/lib/engine/types';
import { heardEnough, isAudible, TONIGHT_S } from '@/lib/library/played';
import { PREPARE, takeOut } from '@/stores/crates';
import { isPlaying, useEngineStore } from '@/stores/engine';
import { useTracksStore } from '@/stores/tracks';

/** The latest plays, the last one first. */
export const useHistoryStore = create<{ plays: Play[] }>()(() => ({ plays: [] }));

export async function loadHistory(): Promise<void> {
  try {
    useHistoryStore.setState({ plays: await engine.plays() });
  } catch (error) {
    toast.error('Could not read the history', { description: errorMessage(error) });
  }
}

/** Paths of what was most likely played tonight. */
export function playedTonight(plays: readonly Play[]): Set<string> {
  const since = Date.now() / 1000 - TONIGHT_S;
  return new Set(plays.filter(({ at }) => at >= since).map(({ path }) => path));
}

async function note(path: string, title: string, artist: string | null): Promise<void> {
  try {
    const play = await engine.addPlay(path, title, artist);
    useHistoryStore.setState((s) => ({ plays: [play, ...s.plays] }));
  } catch (error) {
    toast.error('Could not save the history', {
      id: 'history',
      description: errorMessage(error),
    });
  }
}

/** Takes one play out of the history. */
export async function forgetPlay(id: number): Promise<void> {
  useHistoryStore.setState((s) => ({ plays: s.plays.filter((play) => play.id !== id) }));
  try {
    await engine.removePlay(id);
  } catch (error) {
    toast.error('Could not change the history', { description: errorMessage(error) });
    await loadHistory();
  }
}

/** Longest step that counts as time: after a pause of the reports nobody knows what was heard. */
const STEP_MS = 500;

/**
 * Notes every track that has been heard for a while and takes it out of the ones to play next. It
 * counts again once another one has been on the deck. Returns a stop function.
 */
export function startHistory(): () => void {
  const heard = new Map<number, { path: string; ms: number; noted: boolean }>();
  let last = performance.now();
  return useEngineStore.subscribe(({ decks, mixer }) => {
    const now = performance.now();
    const step = Math.min(STEP_MS, now - last);
    last = now;
    decks.forEach(({ trackId }, deck) => {
      const track = useTracksStore.getState().decks[deck]?.track;
      if (track?.trackId !== trackId || !isPlaying(deck) || !isAudible(mixer, deck)) return;
      let its = heard.get(deck);
      if (its?.path !== track.info.path) {
        its = { path: track.info.path, ms: 0, noted: false };
        heard.set(deck, its);
      }
      its.ms += step;
      if (its.noted || !heardEnough(its.ms / 1000, track.info.durationSeconds)) return;
      its.noted = true;
      const { path, title, artist } = track.info;
      void note(path, title, artist);
      takeOut(PREPARE, path);
    });
  });
}
