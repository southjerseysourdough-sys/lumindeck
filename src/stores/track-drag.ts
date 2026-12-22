import { create } from 'zustand';
import type { LibraryTrack } from '@/lib/engine/types';
import { loadOnDeck } from '@/stores/library';

/** How far the mouse moves before a press becomes a drag. */
const THRESHOLD_PX = 5;

interface TrackDragState {
  drag: { title: string; x: number; y: number } | null;
  /** The deck it would land on. */
  deck: number | null;
}

export const useTrackDragStore = create<TrackDragState>()(() => ({ drag: null, deck: null }));

function deckAt(x: number, y: number): number | null {
  const index = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-deck-index]')
    ?.dataset.deckIndex;
  return index === undefined ? null : Number(index);
}

/**
 * Follows a press on a track until it is let go. Dropped on a deck, the track is loaded there. The
 * browser's own drag and drop is not available: the window uses it for files from Explorer.
 */
export function startTrackDrag(track: LibraryTrack, startX: number, startY: number): void {
  const stop = new AbortController();
  const end = () => {
    stop.abort();
    useTrackDragStore.setState({ drag: null, deck: null });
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
      useTrackDragStore.setState({ drag: { title: track.title, x, y }, deck: deckAt(x, y) });
    },
    listen,
  );
  document.addEventListener(
    'pointerup',
    () => {
      const { deck } = useTrackDragStore.getState();
      end();
      if (deck !== null) loadOnDeck(deck, track.path);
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
