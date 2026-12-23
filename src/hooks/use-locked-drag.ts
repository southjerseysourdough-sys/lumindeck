import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import type { Grip } from '@/lib/performance/scratch';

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

/** Where on a round element the pointer landed. */
function gripOf(event: ReactPointerEvent<HTMLElement>): Grip {
  const box = event.currentTarget.getBoundingClientRect();
  const radius = box.width / 2;
  if (radius === 0) return { x: 0, y: 0 };
  return {
    x: (event.clientX - box.left - radius) / radius,
    y: (event.clientY - box.top - box.height / 2) / radius,
  };
}

interface DragHandlers {
  onStart: () => void;
  /** Raw mouse counts since the last call, and where the drag began. */
  onMove: (counts: { x: number; y: number }, grip: Grip) => void;
  onEnd: () => void;
}

/**
 * Press the left button and pull, with the pointer locked so that a stroke never runs into the edge
 * of the screen. Button up, losing the lock (Esc), `end` or unmount lets go.
 *
 * Handle the press in the capture phase. React renders between the two phases, so a bubble handler
 * would wait for whatever the panel around it changed.
 */
export function useLockedDrag(enabled: boolean, handlers: DragHandlers) {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  const active = useRef<{ element: HTMLElement; cleanup: () => void } | null>(null);

  const end = useCallback(() => {
    const drag = active.current;
    if (!drag) return;
    active.current = null;
    drag.cleanup();
    latest.current.onEnd();
    if (document.pointerLockElement === drag.element) document.exitPointerLock();
  }, []);
  useEffect(() => end, [end]);

  const onPointerDownCapture = (event: ReactPointerEvent<HTMLElement>) => {
    if (!enabled || event.button !== 0 || active.current) return;
    event.preventDefault();
    const element = event.currentTarget;
    const grip = gripOf(event);
    let locked = false;
    const moveEvent = 'onpointerrawupdate' in window ? 'pointerrawupdate' : 'pointermove';
    const onMove = (e: Event) => {
      if (e instanceof MouseEvent) {
        latest.current.onMove({ x: e.movementX, y: e.movementY }, grip);
      }
    };
    const onUp = (e: PointerEvent) => {
      if (e.button === 0) end();
    };
    const onLockChange = () => {
      if (document.pointerLockElement === element) locked = true;
      else if (locked) end();
    };
    active.current = {
      element,
      cleanup: () => {
        document.removeEventListener(moveEvent, onMove);
        document.removeEventListener('pointerup', onUp);
        document.removeEventListener('pointercancel', end);
        document.removeEventListener('pointerlockchange', onLockChange);
      },
    };
    // First, before anything that takes time on screen.
    latest.current.onStart();
    document.addEventListener(moveEvent, onMove);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', end);
    document.addEventListener('pointerlockchange', onLockChange);
    lockPointer(element);
  };

  return { onPointerDownCapture, end };
}
