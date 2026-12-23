import { RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { engine, errorMessage } from '@/lib/engine/client';
import { rise } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { gapExceededQueue } from '@/lib/engine/health';
import { StressTest } from '@/components/shell/stress-test';
import { useEngineStore } from '@/stores/engine';

function Metric({
  label,
  value,
  alert = false,
}: {
  label: string;
  value: string;
  alert?: boolean;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-2xs font-semibold uppercase tracking-wider text-fg-subtle">{label}</dt>
      <dd className={cn('font-mono text-base tabular-nums', alert ? 'text-danger' : 'text-fg')}>
        {value}
      </dd>
    </div>
  );
}

/** The decks fill most windows, so the panel opens below what can be seen. */
function showPanel(panel: HTMLElement | null) {
  panel?.scrollIntoView({ block: 'nearest' });
  rise(panel);
}

/** Real-time health of the audio callback: load, dropouts and timing. */
export function StatsPanel() {
  const stats = useEngineStore((s) => s.stats);
  const output = useEngineStore((s) => s.appInfo?.output.info ?? null);
  if (!stats || !output) return null;
  const pct = (x: number) => `${(x * 100).toFixed(1)} %`;
  return (
    <section
      ref={showPanel}
      aria-label="Engine stats"
      className="rounded-lg border border-line bg-surface-1 p-4"
    >
      <header className="mb-3 flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-fg-muted">Engine</h2>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            engine.resetStats().catch((error: unknown) => {
              toast.error('Could not reset the counters', { description: errorMessage(error) });
            });
          }}
        >
          <RotateCcw />
          Reset counters
        </Button>
      </header>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
        <Metric label="Average load" value={pct(stats.averageLoad)} />
        <Metric label="Peak load" value={pct(stats.peakLoad)} alert={stats.peakLoad >= 1} />
        <Metric label="Overruns" value={String(stats.overruns)} alert={stats.overruns > 0} />
        <Metric label="Late callbacks" value={String(stats.lateCallbacks)} />
        <Metric
          label="Worst gap"
          value={`${stats.worstGapMs.toFixed(1)} ms`}
          alert={gapExceededQueue(stats)}
        />
        <Metric
          label="Driver xruns"
          value={String(stats.backendXruns)}
          alert={stats.backendXruns > 0}
        />
        <Metric
          label="Stream errors"
          value={String(stats.streamErrors)}
          alert={stats.streamErrors > 0}
        />
        <Metric label="Buffer" value={`${String(stats.bufferFrames)} frames`} />
        <Metric label="Output latency" value={`${stats.outputLatencyMs.toFixed(1)} ms`} />
        <Metric label="Callbacks" value={stats.callbacks.toLocaleString()} />
        <Metric label="Sample rate" value={`${String(stats.sampleRate)} Hz`} />
        <Metric label="Channels" value={String(stats.channels)} />
        <Metric label="Driver" value={`${output.host} ${output.mode} · ${output.sampleFormat}`} />
      </dl>
      <StressTest />
    </section>
  );
}
