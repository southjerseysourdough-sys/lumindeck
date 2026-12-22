// Pointer drag interaction adapted from MixCN's Apache-2.0 knob.
// https://github.com/melromyeah/MixCN/blob/b347d3c426d78f6bff511767d107dd8eb6782c6a/components/dj/knob.tsx

import { useId, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';

interface KnobProps {
  label: string;
  value: number;
  min: number;
  max: number;
  resetValue: number;
  onValueChange: (value: number) => void;
  /** `metal` is the hardware look: a brushed cap, a turning skirt and a printed scale. */
  variant?: 'flat' | 'metal';
}

export function Knob({
  label,
  value,
  min,
  max,
  resetValue,
  onValueChange,
  variant = 'flat',
}: KnobProps) {
  const labelId = useId();
  const drag = useRef<{ pointer: number; y: number; value: number } | null>(null);
  const span = max - min;
  const angle = ((value - min) / span) * 270;
  const origin = min < 0 && max > 0 ? (-min / span) * 270 : 0;
  const shown = `${value > 0 ? '+' : ''}${value.toFixed(1)} dB`;
  const style = {
    '--knob-turn': `${(angle - 135).toFixed(2)}deg`,
    '--knob-start': `${Math.min(angle, origin).toFixed(2)}deg`,
    '--knob-end': `${Math.max(angle, origin).toFixed(2)}deg`,
  } as CSSProperties;

  function update(next: number) {
    onValueChange(Math.round(Math.min(max, Math.max(min, next)) * 10) / 10);
  }

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || drag.current) return;
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointer: event.pointerId, y: event.clientY, value };
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (active?.pointer !== event.pointerId) return;
    const delta = ((active.y - event.clientY) * span) / 150;
    active.y = event.clientY;
    active.value = Math.min(max, Math.max(min, active.value + delta * (event.shiftKey ? 0.25 : 1)));
    update(active.value);
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointer === event.pointerId) drag.current = null;
  }

  function keyAdjust(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 0.1 : 1;
    if (event.key === 'ArrowUp' || event.key === 'ArrowRight') update(value + step);
    else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') update(value - step);
    else if (event.key === 'Home') update(min);
    else if (event.key === 'End') update(max);
    else return;
    event.preventDefault();
  }

  return (
    <div className="flex min-w-0 flex-col items-center gap-2">
      <div
        className={variant === 'metal' ? 'gear-knob' : 'mixer-knob'}
        style={style}
        role="slider"
        tabIndex={0}
        aria-labelledby={labelId}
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
        {variant === 'metal' ? (
          <>
            <span className="gear-knob-scale" aria-hidden />
            <span className="gear-knob-skirt" aria-hidden />
            <span className="gear-knob-light" aria-hidden />
            <span className="gear-knob-face" aria-hidden />
            <span className="gear-knob-mark" aria-hidden />
          </>
        ) : (
          <>
            <span className="mixer-knob-scale" aria-hidden />
            <span className="mixer-knob-cap" aria-hidden>
              <span />
            </span>
          </>
        )}
      </div>
      <div className="text-center">
        <div id={labelId} className="text-xs font-semibold text-fg-muted">
          {label}
        </div>
        <div className="mt-0.5 font-mono text-xs text-fg" aria-hidden>
          {shown}
        </div>
      </div>
    </div>
  );
}
