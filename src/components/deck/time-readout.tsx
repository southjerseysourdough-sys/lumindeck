import { useRef } from 'react';
import { predictPosition } from '@/lib/engine/clock';
import { formatTime } from '@/lib/format';
import { useAnimationFrame } from '@/hooks/use-animation-frame';
import { deckSnapshot, engineClock } from '@/stores/engine';

/** Elapsed and remaining time, updated every frame without re-rendering React. */
export function TimeReadout({ deck }: { deck: number }) {
  const elapsedRef = useRef<HTMLSpanElement>(null);
  const remainingRef = useRef<HTMLSpanElement>(null);
  const last = useRef({ elapsed: '', remaining: '' });

  useAnimationFrame((nowMs) => {
    const snap = deckSnapshot(deck);
    let elapsed = 0;
    let remaining = 0;
    if (snap && snap.trackId !== 0 && snap.sampleRate > 0) {
      const pos = engineClock.ready
        ? predictPosition(snap, engineClock.engineNs(nowMs))
        : snap.position;
      elapsed = pos / snap.sampleRate;
      remaining = Math.max(snap.framesTotal - pos, 0) / snap.sampleRate;
    }
    const e = formatTime(elapsed);
    const r = `-${formatTime(remaining)}`;
    if (e !== last.current.elapsed && elapsedRef.current) {
      elapsedRef.current.textContent = e;
      last.current.elapsed = e;
    }
    if (r !== last.current.remaining && remainingRef.current) {
      remainingRef.current.textContent = r;
      last.current.remaining = r;
    }
  });

  return (
    <div className="flex items-end justify-between gap-6">
      <div className="flex flex-col">
        <span className="text-2xs font-semibold uppercase tracking-wider text-fg-subtle">
          Elapsed
        </span>
        <span ref={elapsedRef} className="font-mono text-4xl tabular-nums text-fg">
          0:00.0
        </span>
      </div>
      <div className="flex flex-col items-end">
        <span className="text-2xs font-semibold uppercase tracking-wider text-fg-subtle">
          Remaining
        </span>
        <span ref={remainingRef} className="font-mono text-2xl tabular-nums text-fg-muted">
          -0:00.0
        </span>
      </div>
    </div>
  );
}
