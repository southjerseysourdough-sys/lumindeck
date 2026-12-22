import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { toast } from 'sonner';
import { engine, errorMessage } from '@/lib/engine/client';
import { countsToSeconds, ScratchLink } from '@/lib/performance/scratch';
import { usePerformanceStore } from '@/stores/performance';

interface Grab {
  element: HTMLElement;
  cleanup: () => void;
}

/** Asks for pointer lock with raw mouse counts, falling back to plain lock, then to none. */
function lockPointer(element: HTMLElement): void {
  if (!('requestPointerLock' in element)) return;
  const plain = () => {
    try {
      element.requestPointerLock().catch(() => undefined);
    } catch {
      // No lock: the gesture still works from ordinary pointer movement.
    }
  };
  try {
    element.requestPointerLock({ unadjustedMovement: true }).catch(plain);
  } catch {
    plain();
  }
}

/**
 * Grab-and-pull scratching (docs/performance-ui.md section 2). Press the left button on the
 * platter: the record stops under the hand and the pointer locks. Vertical mouse movement moves
 * the record. Button up, Esc, losing the lock, window blur or unmount lets go.
 *
 * Handle the press in the capture phase. React renders between the two phases, so a bubble handler
 * would wait for whatever the panel around it changed.
 */
export function useScratchGesture(deck: number, enabled: boolean) {
  const link = useMemo(
    () =>
      new ScratchLink(
        {
          grab: () => engine.scratchGrab(deck),
          move: (seconds) => engine.scratchMove(deck, seconds),
          release: () => engine.scratchRelease(deck),
        },
        (error) => {
          toast.error('Scratch command failed', { description: errorMessage(error) });
        },
      ),
    [deck],
  );
  const active = useRef<Grab | null>(null);

  const end = useCallback(() => {
    const grab = active.current;
    if (!grab) return;
    active.current = null;
    grab.cleanup();
    link.release();
    if (document.pointerLockElement === grab.element) document.exitPointerLock();
    if (usePerformanceStore.getState().grabbedDeck === deck) usePerformanceStore.getState().letGo();
  }, [deck, link]);

  useEffect(
    () =>
      usePerformanceStore.subscribe((state) => {
        if (active.current && state.grabbedDeck !== deck) end();
      }),
    [deck, end],
  );
  useEffect(() => end, [end]);

  const onPointerDownCapture = (event: ReactPointerEvent<HTMLElement>) => {
    if (!enabled || event.button !== 0 || active.current) return;
    // First, before anything that takes time on screen.
    link.grab();
    event.preventDefault();
    const element = event.currentTarget;
    let locked = false;
    const moveEvent = 'onpointerrawupdate' in window ? 'pointerrawupdate' : 'pointermove';
    const onMove = (e: Event) => {
      if (e instanceof MouseEvent) link.move(countsToSeconds(e.movementY));
    };
    const onUp = (e: PointerEvent) => {
      if (e.button === 0) end();
    };
    const onLockChange = () => {
      if (document.pointerLockElement === element) locked = true;
      else if (locked) end();
    };
    document.addEventListener(moveEvent, onMove);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', end);
    document.addEventListener('pointerlockchange', onLockChange);
    active.current = {
      element,
      cleanup: () => {
        document.removeEventListener(moveEvent, onMove);
        document.removeEventListener('pointerup', onUp);
        document.removeEventListener('pointercancel', end);
        document.removeEventListener('pointerlockchange', onLockChange);
      },
    };
    usePerformanceStore.getState().grab(deck);
    lockPointer(element);
  };

  return { onPointerDownCapture };
}
