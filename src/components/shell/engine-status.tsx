import { useEngineStore } from '@/stores/engine';
import { audioHealthy } from '@/lib/engine/health';
import { formatRate } from '@/lib/format';
import { cn } from '@/lib/utils';

/** Output device summary with a health dot (red after any likely dropout since the last reset). */
export function EngineStatus() {
  const output = useEngineStore((s) => s.appInfo?.output ?? null);
  const stats = useEngineStore((s) => s.stats);
  if (!output) return null;
  const healthy = stats ? audioHealthy(stats) : true;
  const buffer = stats?.bufferFrames ?? output.requestedBufferFrames;
  return (
    <div
      className="flex h-7 items-center gap-2 rounded-full border border-line bg-surface-2 px-3 text-xs text-fg-muted"
      title={`${output.host} · ${output.device}`}
    >
      <span
        className={cn('size-2 rounded-full', healthy ? 'bg-ok' : 'bg-danger')}
        aria-label={healthy ? 'Audio healthy' : 'Dropouts detected'}
        role="img"
      />
      <span className="max-w-56 truncate text-fg">{output.device}</span>
      <span>{formatRate(output.sampleRate)}</span>
      {buffer != null && buffer > 0 && <span className="tabular-nums">{buffer} frames</span>}
      {stats && stats.outputLatencyMs > 0 && (
        <span className="tabular-nums">{stats.outputLatencyMs.toFixed(1)} ms</span>
      )}
    </div>
  );
}
