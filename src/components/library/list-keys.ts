import type { LibraryTrack } from '@/lib/engine/types';
import { playRow } from '@/lib/library/view';
import { forgetPlay } from '@/stores/history';
import { loadOnDeck, loadOnFreeDeck, rateTrack, useLibraryStore } from '@/stores/library';
import { moveInCrate, removeFromCrate, togglePrepare } from '@/stores/crates';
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

/** Alt and a digit rates the selected track, P prepares it, and up and down move it in its crate. */
function handleAltKey(code: string, tracks: readonly LibraryTrack[], at: number): boolean {
  const path = tracks[at]?.path;
  if (path === undefined) return false;
  // By position, as with the live keys: the top row does not give digits on every keyboard.
  const stars = /^(?:Digit|Numpad)([0-5])$/.exec(code)?.[1];
  const { source, listSort } = useLibraryStore.getState();
  if (stars !== undefined) void rateTrack(path, Number(stars));
  else if (code === 'KeyP') togglePrepare(path);
  else if (code === 'ArrowUp' || code === 'ArrowDown') {
    const down = code === 'ArrowDown';
    const next = tracks[at + (down ? 1 : -1)]?.path;
    if (typeof source === 'number' && !listSort && next !== undefined)
      moveInCrate(source, path, next, down);
  } else return false;
  return true;
}

/** Moves the selection, or does something with the selected track. `true` if the key was one for the list. */
export function handleListKey(
  event: { key: string; code: string; shiftKey: boolean; altKey: boolean },
  tracks: readonly LibraryTrack[],
  page: number,
): boolean {
  const { selected, select, source } = useLibraryStore.getState();
  const at = tracks.findIndex((track) => track.id === selected);
  if (event.altKey) return handleAltKey(event.code, tracks, at);
  if (event.key === 'Delete') {
    const track = tracks[at];
    if (!track || source === 'all') return false;
    // The next one is selected, so that several can go in a row.
    select((tracks[at + 1] ?? tracks[at - 1])?.id ?? null);
    if (source === 'history') void forgetPlay(playRow(track.id));
    else removeFromCrate(source, track.path);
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
