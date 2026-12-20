import { TriangleAlert } from 'lucide-react';
import { useEngineStore } from '@/stores/engine';

/** Shown when the audio engine could not open an output device. */
export function EngineError() {
  const error = useEngineStore((s) => s.appInfo?.engineError ?? null);
  if (!error) return null;
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-lg border border-danger/40 bg-danger/10 p-4 text-sm"
    >
      <TriangleAlert className="mt-0.5 size-5 shrink-0 text-danger" />
      <div>
        <p className="font-semibold text-fg">The audio engine could not start</p>
        <p className="text-fg-muted">{error}</p>
        <p className="mt-1 text-fg-subtle">Connect an output device and restart the app.</p>
      </div>
    </div>
  );
}
