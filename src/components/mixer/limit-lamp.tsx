import { useRef } from 'react';
import { useAnimationFrame } from '@/hooks/use-animation-frame';
import { useEngineStore } from '@/stores/engine';

/** Below this the limiter is only shaving a stray peak and nobody can hear it. */
const VISIBLE_DB = 0.1;

/** Lights while the master limiter turns the output down. */
export function LimitLamp() {
  const lamp = useRef<HTMLDivElement>(null);
  const last = useRef(0);

  useAnimationFrame(() => {
    const reduction = useEngineStore.getState().mixer?.limiterDb ?? 0;
    const shown = reduction < VISIBLE_DB ? 0 : Math.max(0.1, Math.round(reduction * 10) / 10);
    if (!lamp.current || shown === last.current) return;
    last.current = shown;
    lamp.current.toggleAttribute('data-lit', shown > 0);
    lamp.current.setAttribute('aria-valuenow', String(shown));
    lamp.current.setAttribute(
      'aria-valuetext',
      shown > 0 ? `Reducing by ${shown.toFixed(1)} dB` : 'Idle',
    );
  });

  return (
    <div
      ref={lamp}
      role="meter"
      aria-label="Master limiter"
      aria-valuemin={0}
      aria-valuemax={24}
      aria-valuenow={0}
      aria-valuetext="Idle"
      className="gear-lamp gear-legend"
    >
      Limit
    </div>
  );
}
