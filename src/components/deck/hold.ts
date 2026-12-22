import type { KeyboardEvent, PointerEvent } from 'react';

/** Presses on the way down and lets go on the way up, with the mouse, a finger or Enter. */
export function holdHandlers(press: () => void, release: () => void) {
  return {
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0 || event.ctrlKey) return;
      // The release arrives even if the pointer has left the button by then.
      event.currentTarget.setPointerCapture(event.pointerId);
      press();
    },
    onLostPointerCapture: release,
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === 'Enter' && !event.repeat) press();
    },
    onKeyUp: (event: KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === 'Enter') release();
    },
    onBlur: release,
  };
}
