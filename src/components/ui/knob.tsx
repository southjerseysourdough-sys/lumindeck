// Pointer drag interaction adapted from MixCN's Apache-2.0 knob.
// https://github.com/melromyeah/MixCN/blob/b347d3c426d78f6bff511767d107dd8eb6782c6a/components/dj/knob.tsx

import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';

const formatDb = (db: number) => `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`;

/** Pointer travel for the full turn. */
const DRAG_PIXELS = 150;
/** A drag this close to the centre, as a share of the turn, clicks into it. */
const DETENT = 0.02;

interface KnobProps {
  /** Accessible name. */
  label: string;
  /** Name printed under the knob. */
  legend: string;
  value: number;
  min: number;
  max: number;
  /** Double-click value. Inside the range it is also the centre, with a detent. */
  resetValue: number;
  /** Arrow key step; Shift uses `fineStep`, which is also the resolution. */
  step?: number;
  fineStep?: number;
  size?: 'small' | 'large';
  format?: (value: number) => string;
  /** Prints the value all the time instead of only while the knob is in use. */
  showValue?: boolean;
  onValueChange: (value: number) => void;
}

/** A rotary control: a brushed metal cap, a turning skirt and a printed scale. */
export function Knob({
  label,
  legend,
  value,
  min,
  max,
  resetValue,
  step = 1,
  fineStep = 0.1,
  size = 'small',
  format = formatDb,
  showValue = false,
  onValueChange,
}: KnobProps) {
  const drag = useRef<{ pointer: number; y: number; turn: number } | null>(null);
  const centred = resetValue > min && resetValue < max;

  // `turn` runs from 0 to 1. A centred knob gives each side of its centre half of the turn, so
  // an EQ can cut further than it boosts and still sit upright at 0 dB.
  function toTurn(v: number) {
    if (!centred) return (v - min) / (max - min);
    return v < resetValue
      ? (0.5 * (v - min)) / (resetValue - min)
      : 0.5 + (0.5 * (v - resetValue)) / (max - resetValue);
  }

  function fromTurn(turn: number) {
    if (!centred) return min + turn * (max - min);
    if (Math.abs(turn - 0.5) < DETENT) return resetValue;
    return turn < 0.5
      ? min + turn * 2 * (resetValue - min)
      : resetValue + (turn - 0.5) * 2 * (max - resetValue);
  }

  function update(next: number) {
    const rounded = Number((Math.round(next / fineStep) * fineStep).toFixed(3));
    onValueChange(Math.min(max, Math.max(min, rounded)));
  }

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || drag.current) return;
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointer: event.pointerId, y: event.clientY, turn: toTurn(value) };
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (active?.pointer !== event.pointerId) return;
    const delta = (active.y - event.clientY) / DRAG_PIXELS;
    active.y = event.clientY;
    active.turn = Math.min(1, Math.max(0, active.turn + delta * (event.shiftKey ? 0.25 : 1)));
    update(fromTurn(active.turn));
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointer === event.pointerId) drag.current = null;
  }

  function keyAdjust(event: KeyboardEvent<HTMLDivElement>) {
    const by = event.shiftKey ? fineStep : step;
    if (event.key === 'ArrowUp' || event.key === 'ArrowRight') update(value + by);
    else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') update(value - by);
    else if (event.key === 'Home') update(min);
    else if (event.key === 'End') update(max);
    else return;
    event.preventDefault();
  }

  const shown = format(value);
  return (
    <div className="gear-knob-unit" data-show-value={showValue || undefined}>
      <div
        className="gear-knob"
        data-size={size}
        style={{ '--knob-turn': `${(toTurn(value) * 270 - 135).toFixed(2)}deg` } as CSSProperties}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={shown}
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onDoubleClick={() => {
          update(resetValue);
        }}
        onKeyDown={keyAdjust}
      >
        <span className="gear-knob-scale" aria-hidden />
        <span className="gear-knob-skirt" aria-hidden />
        <span className="gear-knob-light" aria-hidden />
        <span className="gear-knob-face" aria-hidden />
        <span className="gear-knob-mark" aria-hidden />
      </div>
      <div className="gear-knob-text" aria-hidden>
        <span className="gear-legend">{legend}</span>
        <span>{shown}</span>
      </div>
    </div>
  );
}
