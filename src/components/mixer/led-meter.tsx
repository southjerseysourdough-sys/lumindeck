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

interface LedMeterProps {
  /** Mixer channel to read; leave out for the master output. */
  deck?: number;
  label: string;
  /** Prints the dB scale to the right of the ladder. */
  scale?: boolean;
}

/** Segmented meter in dBFS, lit straight from the engine's peak level. */
export function LedMeter({ deck, label, scale = false }: LedMeterProps) {
  const meter = useRef<HTMLDivElement>(null);
  const last = useRef(0);

  useAnimationFrame(() => {
    const root = meter.current;
    if (!root) return;
    const mixer = useEngineStore.getState().mixer;
    const peak = deck === undefined ? mixer?.masterPeak : mixer?.channels[deck]?.peak;
    const lit = litSegments(peak ?? 0);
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
      data-scale={scale || undefined}
    >
      {METER_STEPS.map((step, i) => (
        <span key={step} data-tone={segmentTone(step)} style={{ '--i': i + 1 } as CSSProperties}>
          {scale && LABELS[step] && <small aria-hidden>{LABELS[step]}</small>}
        </span>
      ))}
    </div>
  );
}
