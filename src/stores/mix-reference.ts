import { useMemo } from 'react';
import { create } from 'zustand';
import type { MixReference } from '@/lib/library/harmony';
import { transpose } from '@/lib/performance/key';
import { isPlaying, useEngineStore } from '@/stores/engine';
import { usePerformanceStore } from '@/stores/performance';
import { useTracksStore } from '@/stores/tracks';
import { useFactsStore } from '@/stores/waveforms';

/** The deck that has been playing the longest, which is the one the crowd hears. */
const useLongestStore = create<{ deck: number | null }>()(() => ({ deck: null }));

/** Keeps track of which deck has been playing the longest. Returns a stop function. */
export function startMixReference(): () => void {
  const update = () => {
    const { deck } = useLongestStore.getState();
    if (deck !== null && isPlaying(deck)) return;
    const next = useEngineStore.getState().decks.findIndex((_, i) => isPlaying(i));
    const found = next < 0 ? null : next;
    if (found !== deck) useLongestStore.setState({ deck: found });
  };
  update();
  return useEngineStore.subscribe(update);
}

/**
 * What the next track has to go with. The deck that has been playing the longest counts, so that
 * starting the next track does not change the hints. If none plays it is the deck the keys act on,
 * or the other one if that is empty. Tempo and key are the ones the deck shows.
 */
export function useMixReference(): MixReference | null {
  const longest = useLongestStore((s) => s.deck);
  const focus = usePerformanceStore((s) => s.focusDeck);
  const deck = useTracksStore((s) => {
    const others = Object.keys(s.decks).map(Number);
    const order = longest === null ? [focus, ...others] : [longest, focus, ...others];
    return order.find((d) => s.decks[d]?.track) ?? -1;
  });
  const facts = useFactsStore((s) => s.decks[deck]);
  const shift = useEngineStore((s) => s.decks[deck]?.keyShift ?? 0);
  const trackBpm = facts?.tempo?.bpm;
  // To one decimal, so that the list is not gone through again for every report of the engine.
  const bpm = useEngineStore((s) =>
    trackBpm === undefined ? null : Math.round(trackBpm * (s.decks[deck]?.pitch ?? 1) * 10) / 10,
  );
  const key = facts?.key ?? null;
  return useMemo(
    () => (deck < 0 ? null : { deck, key: key && transpose(key, shift), bpm }),
    [deck, key, shift, bpm],
  );
}
