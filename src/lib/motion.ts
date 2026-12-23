import { animate } from 'animejs';

/**
 * Short movements of the interface. Nothing here may stand for the sound: what follows the music is
 * drawn from the engine's position.
 */

/** Whether the user wants movement. */
export function motionAllowed(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: no-preference)').matches
  );
}

/**
 * A leftover transform would blur text and hold on to memory. The library's own way to clean up brings
 * back the start, invisible, when a movement began twice on the same element.
 */
function cleanUp(element: HTMLElement): void {
  element.style.removeProperty('opacity');
  element.style.removeProperty('transform');
}

interface Arrival {
  x?: number;
  y?: number;
  scale?: number;
  duration?: number;
}

function arrive(element: HTMLElement, { x = 0, y = 0, scale = 1, duration = 180 }: Arrival): void {
  if (!motionAllowed()) return;
  animate(element, {
    opacity: [0, 1],
    ...(x !== 0 && { x: [x, 0] }),
    ...(y !== 0 && { y: [y, 0] }),
    ...(scale !== 1 && { scale: [scale, 1] }),
    duration,
    ease: 'out(3)',
    onComplete: () => {
      cleanUp(element);
    },
  });
}

/** For `ref`: a panel or dialog comes up. */
export function rise(element: HTMLElement | null): void {
  if (element) arrive(element, { y: 8 });
}

/** For `ref`: the next page of the same thing. */
export function slideIn(element: HTMLElement | null): void {
  if (element) arrive(element, { x: 14 });
}

/** A pad takes what was given to it. */
export function pulse(element: HTMLElement | null): void {
  if (!element || !motionAllowed()) return;
  animate(element, {
    scale: [0.86, 1],
    duration: 260,
    ease: 'outBack(2.4)',
    onComplete: () => {
      cleanUp(element);
    },
  });
}
