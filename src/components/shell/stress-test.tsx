import { Gauge, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { audioHealthy } from '@/lib/engine/health';
import { useEngineStore } from '@/stores/engine';
import {
  runStressTest,
  STRESS_S,
  stopStressTest,
  stressBlocker,
  useStressStore,
  type StressResult,
} from '@/stores/stress';

const percent = (share: number) => `${(share * 100).toFixed(1)} %`;

function Result({ stats, frames }: StressResult) {
  const healthy = audioHealthy(stats);
  const facts = [
    `average load ${percent(stats.averageLoad)}`,
    `peak ${percent(stats.peakLoad)}`,
    `${String(stats.overruns)} overruns`,
    `${String(stats.backendXruns)} driver xruns`,
    `${String(stats.bufferFrames)} frames of buffer`,
    frames
      ? `${String(frames.dropped)} of ${String(frames.drawn + frames.dropped)} pictures dropped, longest ${frames.worstMs.toFixed(0)} ms`
      : 'pictures not counted, as the window was hidden',
  ];
  return (
    <p role="status" className="text-sm text-fg-muted">
      <span className={healthy ? 'font-semibold text-ok' : 'font-semibold text-danger'}>
        {healthy ? 'No dropouts' : 'The sound dropped out'}
      </span>
      : {facts.join(', ')}.
    </p>
  );
}

/** Tries whether this computer keeps up with the hardest work the app has. */
export function StressTest() {
  const left = useStressStore((s) => s.left);
  const result = useStressStore((s) => s.result);
  const blocker = useEngineStore(stressBlocker);
  const running = left !== null;
  return (
    <div className="mt-4 flex items-center gap-4 border-t border-line pt-3">
      <Button
        variant="secondary"
        size="sm"
        disabled={!running && blocker !== null}
        onClick={() => {
          if (running) stopStressTest();
          else void runStressTest();
        }}
      >
        {running ? <Square /> : <Gauge />}
        {running ? 'Stop' : 'Stress test'}
      </Button>
      {running ? (
        <p className="text-sm text-fg-muted tabular-nums">
          {left} s to go. The sound is off until then.
        </p>
      ) : result ? (
        <Result {...result} />
      ) : (
        <p className="text-sm text-fg-muted">
          Both decks with key lock and all effects for {STRESS_S} seconds, without a sound.{' '}
          {blocker}
        </p>
      )}
    </div>
  );
}
