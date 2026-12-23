import { useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/engine/client';
import { cn } from '@/lib/utils';
import { useEngineStore } from '@/stores/engine';
import { applyOutput } from '@/stores/output';
import { useSettingsStore } from '@/stores/settings';

/** Tells the user when audio could not start, has stopped, or runs on another device than saved. */
export function OutputAlert() {
  const showSettings = useSettingsStore((s) => s.show);
  const output = useEngineStore((s) => s.appInfo?.output ?? null);
  const lost = useEngineStore((s) => s.stats?.streamLost ?? false);
  const [retrying, setRetrying] = useState(false);
  if (!output) return null;

  const down = output.error !== null || lost;
  if (!down && output.notice === null) return null;
  const title = output.error
    ? 'The audio engine could not start'
    : lost
      ? 'The audio device stopped'
      : 'Check your audio output';
  const detail =
    output.error ??
    (lost ? 'It was unplugged, or another app took it over.' : (output.notice ?? ''));

  // If it fails again, the reason replaces the text here.
  const retry = () => {
    setRetrying(true);
    applyOutput(output.config)
      .catch((error: unknown) => {
        toast.error('Audio did not restart', { description: errorMessage(error) });
      })
      .finally(() => {
        setRetrying(false);
      });
  };

  return (
    <div
      role="alert"
      className={cn(
        'flex items-center gap-3 rounded-lg border p-4 text-sm',
        down ? 'border-danger/40 bg-danger/10' : 'border-warn/40 bg-warn/10',
      )}
    >
      <TriangleAlert className={cn('size-5 shrink-0', down ? 'text-danger' : 'text-warn')} />
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-fg">{title}</p>
        <p className="text-fg-muted first-letter:uppercase">{detail}</p>
      </div>
      {down && (
        <Button onClick={retry} disabled={retrying}>
          {retrying ? 'Restarting…' : 'Restart audio'}
        </Button>
      )}
      <Button
        variant="secondary"
        onClick={() => {
          showSettings('sound');
        }}
      >
        Audio settings
      </Button>
    </div>
  );
}
