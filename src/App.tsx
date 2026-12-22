import { useEffect, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { toast } from 'sonner';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { DeckPanel } from '@/components/deck/deck-panel';
import { MixerPanel } from '@/components/mixer/mixer-panel';
import { EngineError } from '@/components/shell/engine-error';
import { StatsPanel } from '@/components/shell/stats-panel';
import { TopBar } from '@/components/shell/top-bar';
import { AUDIO_EXTENSIONS, engine, errorMessage } from '@/lib/engine/client';
import { usePerformanceKeys } from '@/hooks/use-performance-keys';
import { cn } from '@/lib/utils';
import { useEngineStore } from '@/stores/engine';
import { startCrossfaderSync } from '@/stores/performance';
import { useTracksStore } from '@/stores/tracks';

function isAudioPath(path: string): boolean {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return AUDIO_EXTENSIONS.includes(ext);
}

export function App() {
  const appInfo = useEngineStore((s) => s.appInfo);
  const setAppInfo = useEngineStore((s) => s.setAppInfo);
  const ingest = useEngineStore((s) => s.ingest);
  const load = useTracksStore((s) => s.load);
  const [statsOpen, setStatsOpen] = useState(false);
  const [dropping, setDropping] = useState(false);
  usePerformanceKeys();

  useEffect(() => startCrossfaderSync(), []);

  useEffect(() => {
    let cancelled = false;
    engine
      .appInfo()
      .then(async (info) => {
        if (cancelled) return;
        setAppInfo(info);
        document.title = info.name;
        if (info.output) {
          await engine.subscribe((event) => {
            ingest(event, performance.now());
          });
        }
      })
      .catch((error: unknown) => {
        toast.error('Could not reach the engine', { description: errorMessage(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [setAppInfo, ingest]);

  useEffect(() => {
    if (!appInfo?.output) return;
    const unlisten = getCurrentWebview().onDragDropEvent((event) => {
      const payload = event.payload;
      if (payload.type === 'over' || payload.type === 'enter') {
        setDropping(true);
      } else if (payload.type === 'leave') {
        setDropping(false);
      } else {
        setDropping(false);
        const path = payload.paths.find(isAudioPath);
        const scale = window.devicePixelRatio;
        const target = document
          .elementFromPoint(payload.position.x / scale, payload.position.y / scale)
          ?.closest<HTMLElement>('[data-deck-index]');
        if (path) void load(Number(target?.dataset.deckIndex ?? 0), path);
        else if (payload.paths.length > 0) toast.error('That file type is not supported');
      }
    });
    return () => {
      void unlisten.then((fn) => {
        fn();
      });
    };
  }, [appInfo?.output, load]);

  const deckCount = appInfo?.deckCount ?? 0;

  return (
    <TooltipProvider delayDuration={400}>
      <div className="flex h-full flex-col">
        <TopBar
          statsOpen={statsOpen}
          onToggleStats={() => {
            setStatsOpen((v) => !v);
          }}
        />
        <main
          className={cn(
            'flex flex-1 flex-col gap-4 overflow-auto p-4 transition-colors duration-180',
            dropping && 'bg-surface-1',
          )}
        >
          <EngineError />
          {deckCount > 0 && (
            <div className="grid grid-cols-[minmax(0,1fr)_clamp(420px,32vw,460px)_minmax(0,1fr)] items-start gap-4">
              <DeckPanel deck={0} />
              <MixerPanel />
              {deckCount > 1 && <DeckPanel deck={1} />}
            </div>
          )}
          {statsOpen && <StatsPanel />}
        </main>
      </div>
      <Toaster position="bottom-right" />
    </TooltipProvider>
  );
}
