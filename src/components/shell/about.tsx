import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { engine, errorMessage } from '@/lib/engine/client';
import { useEngineStore } from '@/stores/engine';

/** Only in a build that can check who made an update, see `updates.rs`. */
function Updates() {
  const [busy, setBusy] = useState(false);
  /** The newer version; null when there is none. */
  const [found, setFound] = useState<string | null>();

  const run = async (what: string, job: () => Promise<void>) => {
    setBusy(true);
    try {
      await job();
    } catch (error) {
      toast.error(what, { description: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {typeof found === 'string' ? (
        <Button
          size="sm"
          disabled={busy}
          onClick={() => {
            void run('Could not install the update', async () => {
              await engine.installUpdate();
            });
          }}
        >
          {busy ? 'Getting it…' : `Install ${found} and restart`}
        </Button>
      ) : (
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() => {
            void run('Could not look for updates', async () => {
              setFound(await engine.findUpdate());
            });
          }}
        >
          Look for updates
        </Button>
      )}
      <p role="status" className="text-xs text-fg-muted">
        {found === null && 'This is the newest version.'}
      </p>
    </>
  );
}

/** What version this is, and whose work is in it. */
export function About() {
  const app = useEngineStore((s) => s.appInfo);
  if (!app) return null;
  return (
    <section aria-label="About" className="flex flex-wrap items-center gap-3">
      <p className="text-sm text-fg">
        {app.name} {app.version}
      </p>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => {
          engine.showLicenses().catch((error: unknown) => {
            toast.error('Could not show the licenses', { description: errorMessage(error) });
          });
        }}
      >
        Open source licenses
      </Button>
      {app.updates && <Updates />}
    </section>
  );
}
