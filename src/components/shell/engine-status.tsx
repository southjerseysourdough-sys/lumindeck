import { Settings2 } from 'lucide-react';
import { useEngineStore } from '@/stores/engine';
import { audioHealthy } from '@/lib/engine/health';
import { formatRate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useSettingsStore } from '@/stores/settings';

/**
 * Output device summary with a health dot (red after any likely dropout since the last reset).
 * Opens the audio settings.
 */
export function EngineStatus() {
  const showSettings = useSettingsStore((s) => s.show);
  const output = useEngineStore((s) => s.appInfo?.output ?? null);
  const stats = useEngineStore((s) => s.stats);
  if (!output) return null;
  const { info } = output;
  const healthy = info !== null && (stats ? audioHealthy(stats) : true);
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={() => {
        showSettings('sound');
      }}
      className="flex h-9 min-w-0 items-center gap-2 rounded-full border border-line bg-surface-2 px-3 text-xs text-fg-muted transition-colors duration-120 hover:bg-surface-3"
      title={info ? `${info.device}. Click for audio settings.` : 'Audio settings'}
    >
      <span
        className={cn('size-2 shrink-0 rounded-full', healthy ? 'bg-ok' : 'bg-danger')}
        aria-label={!info ? 'Audio stopped' : healthy ? 'Audio healthy' : 'Dropouts detected'}
        role="img"
      />
      {info ? (
        <>
          <span className="max-w-56 min-w-0 truncate text-fg">{info.device}</span>
          <span>{formatRate(info.sampleRate)}</span>
          {info.mode === 'exclusive' && <span>Exclusive</span>}
          {stats && stats.outputLatencyMs > 0 && (
            <span className="tabular-nums">{stats.outputLatencyMs.toFixed(1)} ms</span>
          )}
        </>
      ) : (
        <span className="text-fg">No audio</span>
      )}
      <Settings2 className="size-4 shrink-0" aria-hidden />
      <span className="sr-only">Audio settings</span>
    </button>
  );
}
