import { create } from 'zustand';
import type { LibraryTrack } from '@/lib/engine/types';
import { addToCrate, moveInCrate } from '@/stores/crates';
import { loadOnDeck, useLibraryStore } from '@/stores/library';

/** How far the mouse moves before a press becomes a drag. */
const THRESHOLD_PX = 5;

interface TrackDragState {
  drag: { title: string; x: number; y: number } | null;
  /** What it would land on: a deck, a crate, or a place in the crate on show. */
  deck: number | null;
  crate: number | null;
  row: { path: string; after: boolean } | null;
}

const NOWHERE = { deck: null, crate: null, row: null };

export const useTrackDragStore = create<TrackDragState>()(() => ({ drag: null, ...NOWHERE }));

function targetAt(x: number, y: number): Omit<TrackDragState, 'drag'> {
  const under = document.elementFromPoint(x, y);
  const find = (what: string) => under?.closest<HTMLElement>(what);
  const deck = find('[data-deck-index]')?.dataset.deckIndex;
  if (deck !== undefined) return { ...NOWHERE, deck: Number(deck) };
  const crate = find('[data-crate-id]')?.dataset.crateId;
  if (crate !== undefined) return { ...NOWHERE, crate: Number(crate) };
  const row = find('[data-track-path]');
  const path = row?.dataset.trackPath;
  const { source, listSort } = useLibraryStore.getState();
  // Only a crate in its own order can be put in order.
  if (!row || path === undefined || typeof source !== 'number' || listSort) return NOWHERE;
  const { top, height } = row.getBoundingClientRect();
  return { ...NOWHERE, row: { path, after: y > top + height / 2 } };
}

/**
 * Follows a press on a track until it is let go. Dropped on a deck, the track is loaded there, and on
 * a crate it is added to that. Within a crate it moves. The browser's own drag and drop is not
 * available: the window uses it for files from Explorer.
 */
export function startTrackDrag(track: LibraryTrack, startX: number, startY: number): void {
  const stop = new AbortController();
  const end = () => {
    stop.abort();
    useTrackDragStore.setState({ drag: null, ...NOWHERE });
  };
  const listen = { signal: stop.signal, capture: true };
  document.addEventListener(
    'pointermove',
    ({ clientX: x, clientY: y, buttons }) => {
      if (buttons === 0) {
        end();
        return;
      }
      const near = Math.hypot(x - startX, y - startY) < THRESHOLD_PX;
      if (near && !useTrackDragStore.getState().drag) return;
      useTrackDragStore.setState({ drag: { title: track.title, x, y }, ...targetAt(x, y) });
    },
    listen,
  );
  document.addEventListener(
    'pointerup',
    () => {
      const { deck, crate, row } = useTrackDragStore.getState();
      const { source } = useLibraryStore.getState();
      end();
      if (deck !== null) loadOnDeck(deck, track.path);
      if (crate !== null) addToCrate(crate, track.path);
      if (row && typeof source === 'number') moveInCrate(source, track.path, row.path, row.after);
    },
    listen,
  );
  document.addEventListener('pointercancel', end, listen);
  window.addEventListener('blur', end, listen);
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') end();
    },
    listen,
  );
}
