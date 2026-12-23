import { useRef } from 'react';
import { useAnimationFrame } from '@/hooks/use-animation-frame';
import { formatLength } from '@/lib/format';
import { litSegments, METER_STEPS, segmentTone } from '@/lib/gear/meter';
import { cn } from '@/lib/utils';
import { useEngineStore } from '@/stores/engine';
import { toggleRecording, useRecordingStore } from '@/stores/recording';

const TONES = { ok: 'bg-ok', warn: 'bg-warn', clip: 'bg-danger' };

/** The level that goes into the file. */
function Level() {
  const bar = useRef<HTMLSpanElement>(null);
  const last = useRef(-1);
  useAnimationFrame(() => {
    const lit = litSegments(useEngineStore.getState().mixer?.masterPeak ?? 0);
    if (!bar.current || lit === last.current) return;
    last.current = lit;
    [...bar.current.children].forEach((segment, i) => {
      segment.classList.toggle('opacity-20', i >= lit);
    });
  });
  return (
    <span ref={bar} className="flex h-3 gap-px" aria-hidden>
      {METER_STEPS.map((step) => (
        <span key={step} className={cn('w-0.5 rounded-xs opacity-20', TONES[segmentTone(step)])} />
      ))}
    </span>
  );
}

/** Records the master output, and shows how long and how loud it is. */
export function RecordButton() {
  // Whole seconds: the engine reports 60 times as often.
  const seconds = useEngineStore((s) => s.recording && Math.floor(s.recording.seconds));
  const gaps = useEngineStore((s) => (s.recording?.missed ?? 0) > 0);
  const busy = useRecordingStore((s) => s.busy);
  const format = useRecordingStore((s) => s.format);
  const on = seconds !== null;
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={on ? 'Stop recording' : 'Record'}
      disabled={busy}
      title={
        on
          ? `Stop recording${gaps ? '. The disk is too slow: parts are missing.' : ''}`
          : `Record the master to a ${format.toUpperCase()} file in your music folder`
      }
      onClick={() => {
        void toggleRecording();
      }}
      className={cn(
        'hit flex h-8 shrink-0 items-center gap-2 rounded-md border px-2 text-xs transition-colors duration-120',
        on
          ? 'border-danger/60 bg-surface-3 text-fg'
          : 'border-line bg-surface-2 text-fg-muted hover:text-fg',
      )}
    >
      <span
        className="grid size-4 place-items-center rounded-full border border-current"
        aria-hidden
      >
        <span className={cn('size-2 rounded-full', on ? 'bg-danger' : 'bg-current')} />
      </span>
      {on && (
        <>
          <span className={cn('min-w-8 text-right tabular-nums', gaps && 'text-warn')}>
            {formatLength(seconds)}
          </span>
          <Level />
        </>
      )}
    </button>
  );
}
