import { useEffect, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { toast } from 'sonner';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { DeckPanel } from '@/components/deck/deck-panel';
import { DragGhost } from '@/components/library/drag-ghost';
import { LibraryPanel } from '@/components/library/library-panel';
import { FxBar } from '@/components/mixer/fx-bar';
import { MixerPanel } from '@/components/mixer/mixer-panel';
import { Announcer } from '@/components/shell/announcer';
import { CloseQuestion } from '@/components/shell/close-question';
import { Settings } from '@/components/shell/settings';
import { Splash } from '@/components/shell/splash';
import { Welcome } from '@/components/shell/welcome';
import { OutputAlert } from '@/components/shell/output-alert';
import { StatsPanel } from '@/components/shell/stats-panel';
import { TopBar } from '@/components/shell/top-bar';
import { AUDIO_EXTENSIONS, engine, errorMessage } from '@/lib/engine/client';
import { WaveformBand } from '@/components/waveform/waveform-band';
import { usePerformanceKeys } from '@/hooks/use-performance-keys';
import { cn } from '@/lib/utils';
import { useEngineStore } from '@/stores/engine';
import { startBendSync, startCrossfaderSync } from '@/stores/performance';
import { startScratchSync } from '@/stores/scratch';
import { useTracksStore } from '@/stores/tracks';
import { startWaveformSync } from '@/stores/waveforms';
import { startCueSync } from '@/stores/cues';
import { loadCrates } from '@/stores/crates';
import { readLayout } from '@/stores/keys';
import { startRecordingNews } from '@/stores/recording';
import { loadHistory, startHistory } from '@/stores/history';
import { startLibrary, useLibraryStore } from '@/stores/library';
import { startMidi } from '@/stores/midi';
import { startMixReference } from '@/stores/mix-reference';
import { startPitchFollow } from '@/stores/pitch';
import { startWelcome } from '@/stores/welcome';
import { startMotorSync } from '@/stores/platter';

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
  /** The engine has answered, whatever it said. */
  const [started, setStarted] = useState(false);
  const [dropping, setDropping] = useState(false);
  const browsing = useLibraryStore((s) => s.open);
  const moves = useLibraryStore((s) => s.moves);
  const engineUp = appInfo?.output.info != null;
  usePerformanceKeys();

  useEffect(() => {
    void readLayout();
  }, []);
  useEffect(() => startCrossfaderSync(), []);
  useEffect(() => startBendSync(), []);
  useEffect(() => startScratchSync(), []);
  useEffect(() => startWaveformSync(), []);
  useEffect(() => startCueSync(), []);
  useEffect(() => startPitchFollow(), []);
  useEffect(() => startMotorSync(), []);
  useEffect(() => startLibrary(), []);
  useEffect(() => startWelcome(), []);
  useEffect(() => startHistory(), []);
  useEffect(() => startRecordingNews(), []);
  useEffect(() => {
    void loadCrates();
    void loadHistory();
  }, [moves]);
  useEffect(() => startMixReference(), []);
  useEffect(() => startMidi(), []);

  useEffect(() => {
    let cancelled = false;
    engine
      .appInfo()
      .then(async (info) => {
        if (cancelled) return;
        setAppInfo(info);
        document.title = info.name;
        if (info.libraryError !== null) {
          toast.warning('Track analysis will not be saved', {
            description: info.libraryError,
            duration: Infinity,
            closeButton: true,
          });
        }
        await engine.subscribe((event) => {
          ingest(event, performance.now());
        });
      })
      .catch((error: unknown) => {
        toast.error('Could not reach the engine', { description: errorMessage(error) });
      })
      .finally(() => {
        if (!cancelled) setStarted(true);
      });
    return () => {
      cancelled = true;
    };
  }, [setAppInfo, ingest]);

  useEffect(() => {
    if (!engineUp) return;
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
  }, [engineUp, load]);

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
          data-browsing={browsing || undefined}
          className={cn(
            'flex flex-1 flex-col gap-4 overflow-auto p-4 transition-colors duration-180 [@media(max-height:820px)]:gap-2 [@media(max-height:820px)]:py-2',
            dropping && 'bg-surface-1',
          )}
        >
          <OutputAlert />
          {deckCount > 0 && <WaveformBand deckCount={deckCount} />}
          {deckCount > 0 && !browsing && <FxBar deckCount={deckCount} />}
          {deckCount > 0 && (
            <div
              className={cn(
                'grid shrink-0 items-start gap-4',
                browsing
                  ? 'grid-cols-2'
                  : 'grid-cols-[minmax(0,1fr)_clamp(420px,32vw,460px)_minmax(0,1fr)]',
              )}
            >
              <DeckPanel deck={0} compact={browsing} />
              <div className={browsing ? 'hidden' : 'contents'}>
                <MixerPanel />
              </div>
              {deckCount > 1 && <DeckPanel deck={1} compact={browsing} />}
            </div>
          )}
          {deckCount > 0 && browsing && <LibraryPanel />}
          {statsOpen && <StatsPanel />}
        </main>
      </div>
      <Settings />
      <Welcome />
      <CloseQuestion />
      <Announcer deckCount={deckCount} />
      <Splash name={appInfo?.name ?? ''} ready={started} />
      <DragGhost />
      <Toaster position="bottom-right" />
    </TooltipProvider>
  );
}
