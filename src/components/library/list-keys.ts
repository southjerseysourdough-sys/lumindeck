import type { LibraryTrack } from '@/lib/engine/types';
import { loadOnDeck, loadOnFreeDeck, rateTrack, useLibraryStore } from '@/stores/library';
import { usePerformanceStore } from '@/stores/performance';

/** How far each key moves the selection, given the rows on a page. */
function step(key: string, page: number): number {
  switch (key) {
    case 'ArrowUp':
      return -1;
    case 'ArrowDown':
      return 1;
    case 'PageUp':
      return -page;
    case 'PageDown':
      return page;
    case 'Home':
      return -Infinity;
    case 'End':
      return Infinity;
    default:
      return 0;
  }
}

/** Moves the selection, or loads or rates (Alt and a digit) the selected track. `true` if the key was one for the list. */
export function handleListKey(
  event: { key: string; code: string; shiftKey: boolean; altKey: boolean },
  tracks: readonly LibraryTrack[],
  page: number,
): boolean {
  const { selected, select } = useLibraryStore.getState();
  const at = tracks.findIndex((track) => track.id === selected);
  if (event.altKey) {
    // By position, as with the live keys: the top row does not give digits on every keyboard.
    const stars = /^(?:Digit|Numpad)([0-5])$/.exec(event.code)?.[1];
    const path = tracks[at]?.path;
    if (stars === undefined || path === undefined) return false;
    void rateTrack(path, Number(stars));
    return true;
  }
  if (event.key === 'Enter') {
    const path = tracks[at]?.path;
    if (path === undefined) return false;
    // Shift means the other deck, as with every key.
    if (event.shiftKey) loadOnDeck(1 - usePerformanceStore.getState().focusDeck, path);
    else loadOnFreeDeck(path);
    return true;
  }
  const by = step(event.key, page);
  if (by === 0) return false;
  const to = at < 0 && by === 1 ? 0 : Math.min(tracks.length - 1, Math.max(0, at + by));
  select(tracks[to]?.id ?? null);
  return true;
}
