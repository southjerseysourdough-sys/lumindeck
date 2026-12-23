import { useEffect, useRef, type PointerEvent } from 'react';
import { Slider } from 'radix-ui';
import { useCrossfaderPosition, usePerformanceStore } from '@/stores/performance';

const MARKS = Array.from({ length: 11 }, (_, i) => i);
/** What is left of a movement while Shift is held. */
const FINE = 0.25;
/** Of the whole travel (2), for one notch of the wheel. */
const NOTCH = 0.04;
/** A mouse can report 1000 times a second. Every 4 ms is as fast as a hand can cut. */
const EVERY_MS = 4;

interface Drag {
  pointer: number;
  /** Where the mouse and the fader were when the drag, or fine movement, began. */
  x: number;
  from: number;
  fine: boolean;
  /** Mouse pixels from end to end. */
  travel: number;
}

const clamp = (value: number) => Math.min(1, Math.max(-1, value));

/**
 * The crossfader under the mouse. The cap goes where the mouse goes, from where it was taken: it
 * does not jump to the pointer. Shift is for fine movement, and a click beside the cap brings it there.
 */
export function Crossfader({ initial }: { initial: number }) {
  const position = useCrossfaderPosition() ?? initial;
  const moveRest = usePerformanceStore((s) => s.moveRest);
  const root = useRef<HTMLSpanElement>(null);
  const cap = useRef<HTMLSpanElement>(null);
  const drag = useRef<Drag | null>(null);
  /** Presses in a row that were on the cap. */
  const onCapInARow = useRef(0);
  const seen = useRef(position);
  useEffect(() => {
    seen.current = position;
  }, [position]);

  // Not only once per frame: a quick cut can be over by then.
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    let last = 0;
    const move = (event: Event) => {
      const active = drag.current;
      if (!(event instanceof MouseEvent) || !active) return;
      if (event.type === 'pointerrawupdate' && event.timeStamp - last < EVERY_MS) return;
      last = event.timeStamp;
      if (event.shiftKey !== active.fine) {
        active.from = seen.current;
        active.x = event.clientX;
        active.fine = event.shiftKey;
      }
      const moved = ((event.clientX - active.x) / active.travel) * 2 * (active.fine ? FINE : 1);
      const next = clamp(active.from + moved);
      if (next === seen.current) return;
      seen.current = next;
      moveRest(next);
    };
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || drag.current) return;
      event.preventDefault();
      // Shift turns the wheel sideways.
      const turned = event.deltaY || event.deltaX;
      if (turned === 0) return;
      // Away from you is to the right, as up is more on every other control.
      seen.current = clamp(seen.current - Math.sign(turned) * NOTCH * (event.shiftKey ? FINE : 1));
      moveRest(seen.current);
    };
    element.addEventListener('pointerrawupdate', move);
    element.addEventListener('pointermove', move);
    element.addEventListener('wheel', wheel, { passive: false });
    return () => {
      element.removeEventListener('pointerrawupdate', move);
      element.removeEventListener('pointermove', move);
      element.removeEventListener('wheel', wheel);
    };
  }, [moveRest]);

  const start = (event: PointerEvent<HTMLSpanElement>) => {
    // In place of the slider's own mouse handling; its keys and its name stay.
    event.preventDefault();
    if (event.button !== 0 || drag.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const rail = event.currentTarget.getBoundingClientRect();
    const width = cap.current?.offsetWidth ?? 0;
    const travel = Math.max(1, rail.width - width);
    const onCap = event.target instanceof Node && cap.current?.contains(event.target);
    onCapInARow.current = onCap ? onCapInARow.current + 1 : 0;
    let from = seen.current;
    if (!onCap) {
      from = clamp(((event.clientX - rail.left - width / 2) / travel) * 2 - 1);
      seen.current = from;
      moveRest(from);
    }
    const { pointerId: pointer, clientX: x, shiftKey: fine } = event;
    drag.current = { pointer, x, from, fine, travel };
  };
  const end = (event: PointerEvent<HTMLSpanElement>) => {
    if (drag.current?.pointer === event.pointerId) drag.current = null;
  };

  const percent = Math.round(position * 100);
  return (
    <div className="gear-cross-slot">
      <div className="gear-cross-marks" aria-hidden>
        {MARKS.map((mark) => (
          <span key={mark} data-major={mark % 5 === 0 || undefined} />
        ))}
      </div>
      <Slider.Root
        ref={root}
        min={-100}
        max={100}
        value={[position * 100]}
        onValueChange={([value]) => {
          if (value !== undefined) moveRest(value / 100);
        }}
        onPointerDown={start}
        onPointerMove={(event) => {
          event.preventDefault();
        }}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
        // Not on the cap: the clicks of a captured mouse come here. The first one beside it brought
        // the cap to the mouse, and there it should stay.
        onDoubleClick={() => {
          if (onCapInARow.current > 1) moveRest(0);
        }}
        className="gear-cross"
      >
        <Slider.Track
          className="gear-cross-rail"
          title="Pull the cap to fade. Shift is finer, the wheel moves it in steps, a double click centers it."
        />
        <Slider.Thumb
          ref={cap}
          className="gear-cross-cap"
          aria-label="Crossfader"
          aria-valuetext={
            percent === 0 ? 'Center' : `${percent < 0 ? 'A' : 'B'} ${String(Math.abs(percent))}%`
          }
        />
      </Slider.Root>
    </div>
  );
}
