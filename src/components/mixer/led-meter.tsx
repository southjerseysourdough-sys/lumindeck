import { useRef, type CSSProperties } from 'react';
import { useAnimationFrame } from '@/hooks/use-animation-frame';
import { litSegments, METER_STEPS, segmentTone } from '@/lib/gear/meter';
import { useEngineStore } from '@/stores/engine';

const LABELS: Partial<Record<number, string>> = {
  [-48]: '48',
  [-30]: '30',
  [-18]: '18',
  [-12]: '12',
  [-6]: '6',
  [-0.3]: '0',
};

/** Segmented channel meter in dBFS, lit straight from the engine's peak level. */
export function LedMeter({ deck, label }: { deck: number; label: string }) {
  const meter = useRef<HTMLDivElement>(null);
  const last = useRef(0);

  useAnimationFrame(() => {
    const root = meter.current;
    if (!root) return;
    const lit = litSegments(useEngineStore.getState().mixer?.channels[deck]?.peak ?? 0);
    if (lit === last.current) return;
    last.current = lit;
    root.style.setProperty('--lit', String(lit));
    const db = METER_STEPS[lit - 1];
    root.setAttribute('aria-valuenow', String(db ?? -60));
    root.setAttribute('aria-valuetext', db === undefined ? 'No signal' : `${String(db)} dBFS`);
  });

  return (
    <div
      ref={meter}
      role="meter"
      aria-label={label}
      aria-valuemin={-60}
      aria-valuemax={0}
      aria-valuenow={-60}
      aria-valuetext="No signal"
      className="gear-meter"
    >
      {METER_STEPS.map((step, i) => (
        <span key={step} data-tone={segmentTone(step)} style={{ '--i': i + 1 } as CSSProperties}>
          {LABELS[step] && <small aria-hidden>{LABELS[step]}</small>}
        </span>
      ))}
    </div>
  );
}
