import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { engine, errorMessage } from '@/lib/engine/client';
import { useEngineStore } from '@/stores/engine';

function failed(error: unknown): void {
  toast.error('The app did not answer', { description: errorMessage(error) });
}

/** Asks before the window closes while a deck plays or a recording runs. */
export function CloseQuestion() {
  const [open, setOpen] = useState(false);
  const name = useEngineStore((s) => s.appInfo?.name ?? '');
  const recording = useEngineStore((s) => s.recording !== null);

  useEffect(() => {
    const unlisten = listen('close-asked', () => {
      setOpen(true);
    });
    return () => {
      void unlisten.then((stop) => {
        stop();
      });
    };
  }, []);

  const stay = () => {
    setOpen(false);
    engine.stayOpen().catch(failed);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) stay();
      }}
    >
      <DialogContent className="w-[min(420px,calc(100vw-2rem))] gap-2 p-6">
        <DialogTitle>Close {name}?</DialogTitle>
        <DialogDescription>
          {recording
            ? 'A recording is running. It ends here and is saved.'
            : 'A deck is playing. The music stops.'}
        </DialogDescription>
        <div className="mt-4 flex justify-end gap-2">
          <Button
            variant="ghost"
            onClick={() => {
              engine.quit().catch(failed);
            }}
          >
            Close the app
          </Button>
          <Button autoFocus onClick={stay}>
            Keep it open
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
