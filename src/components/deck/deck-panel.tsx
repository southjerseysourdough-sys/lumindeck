import { open } from '@tauri-apps/plugin-dialog';
import { Eject, FolderOpen, Loader2, SkipBack } from 'lucide-react';
import { toast } from 'sonner';
import { useShallow } from 'zustand/react/shallow';
import { Cover } from '@/components/cover';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { AUDIO_EXTENSIONS, engine, errorMessage } from '@/lib/engine/client';
import { formatChannels, formatRate } from '@/lib/format';
import { slideIn } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useEngineStore } from '@/stores/engine';
import { useKeyLabels } from '@/stores/keys';
import { usePerformanceStore } from '@/stores/performance';
import { useTrackDragStore } from '@/stores/track-drag';
import { useTracksStore } from '@/stores/tracks';
import { CuePads } from './cue-pads';
import { KeyControls } from './key-controls';
import { LoopControls } from './loop-controls';
import { PositionBar } from './position-bar';
import { TimeReadout } from './time-readout';
import { TrackFacts } from './track-facts';
import { Turntable } from './turntable';

const DECK_LETTERS = ['A', 'B', 'C', 'D'];
const EMPTY_DECK = { track: null, pending: false } as const;

function run(action: Promise<unknown>, failure: string) {
  action.catch((error: unknown) => {
    toast.error(failure, { description: errorMessage(error) });
  });
}

interface DeckPanelProps {
  deck: number;
  /** Shows only the track and where it is, to leave room for the library. */
  compact?: boolean;
}

export function DeckPanel({ deck, compact = false }: DeckPanelProps) {
  const letter = DECK_LETTERS[deck] ?? String(deck + 1);
  const { track, pending } = useTracksStore((s) => s.decks[deck] ?? EMPTY_DECK);
  const load = useTracksStore((s) => s.load);
  const unload = useTracksStore((s) => s.unload);
  const engineReady = useEngineStore((s) => s.appInfo?.output != null);
  const live = useEngineStore(
    useShallow((s) => {
      const d = s.decks[deck];
      return {
        trackId: d?.trackId ?? 0,
        // A deck that only plays while a cue is held counts as stopped.
        playing: (d?.playing ?? false) && !d?.previewing,
        decoding: d?.loading ?? false,
      };
    }),
  );

  const hasTrack = track?.trackId === live.trackId;
  const focused = usePerformanceStore((s) => s.focusDeck === deck);
  const setFocus = usePerformanceStore((s) => s.setFocus);
  const keys = useKeyLabels();
  const dropping = useTrackDragStore((s) => s.deck === deck);

  const pickFile = async () => {
    const selected = await open({
      multiple: false,
      directory: false,
      title: `Load a track to deck ${letter}`,
      filters: [{ name: 'Audio', extensions: AUDIO_EXTENSIONS }],
    });
    if (typeof selected === 'string') await load(deck, selected);
  };

  const togglePlay = () => {
    run(live.playing ? engine.pause(deck) : engine.play(deck), 'The engine did not respond');
  };

  const returnToStart = () => {
    run(engine.seek(deck, 0), 'Could not seek');
  };

  return (
    <section
      aria-label={`Deck ${letter}`}
      data-deck-index={deck}
      data-deck-color={letter}
      data-focused={focused || undefined}
      onPointerDownCapture={() => {
        setFocus(deck);
      }}
      className={cn(
        '@container min-w-0 flex flex-col gap-3 rounded-lg border bg-surface-1 p-4 [@media(max-height:820px)]:gap-2 transition-[border-color,box-shadow] duration-120',
        focused
          ? 'border-[var(--strip-accent)] shadow-[0_0_0_1px_var(--strip-accent)]'
          : 'border-line',
        dropping && 'bg-surface-3',
        compact && 'gap-2 py-3',
      )}
    >
      <header className="flex items-start gap-3">
        <div
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-md border border-line-strong bg-surface-2 text-sm font-bold',
            live.playing ? 'border-current bg-bg text-[var(--strip-accent)]' : 'text-fg-muted',
          )}
          aria-hidden
        >
          {letter}
        </div>
        {track && <Cover path={track.info.path} className="size-9 rounded-md" />}
        {focused && <span className="sr-only">Keyboard focus deck</span>}
        <div key={track?.trackId ?? 0} ref={track ? slideIn : null} className="min-w-0 flex-1">
          {track ? (
            <>
              <h2 className="truncate text-base font-semibold text-fg" title={track.info.path}>
                {track.info.title || 'Untitled'}
              </h2>
              <p className="truncate text-xs text-fg-muted">
                {track.info.artist && `${track.info.artist} · `}
                {formatRate(track.info.sourceSampleRate)}{' '}
                {formatChannels(track.info.sourceChannels)}
                {track.info.sourceSampleRate !== track.sampleRate &&
                  ` · resampled to ${formatRate(track.sampleRate)}`}
                {live.decoding && ' · decoding…'}
              </p>
            </>
          ) : (
            <>
              <h2 className="text-base font-semibold text-fg-muted">No track loaded</h2>
              <p className="text-xs text-fg-subtle">
                {compact ? (
                  'Drop a track or an audio file here.'
                ) : (
                  <>
                    Drop an audio file here
                    <span className="@max-[360px]:hidden">
                      {` or open the library${keys('library').hint}`}
                    </span>
                    .
                  </>
                )}
              </p>
            </>
          )}
        </div>
        <div className="flex gap-2">
          {hasTrack && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Return to start"
                  onClick={returnToStart}
                >
                  <SkipBack />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Return to start</TooltipContent>
            </Tooltip>
          )}
          <Button
            variant="outline"
            className="h-9"
            disabled={!engineReady || pending}
            onClick={() => {
              void pickFile();
            }}
          >
            {pending ? <Loader2 className="animate-spin" /> : <FolderOpen />}
            <span className="@max-[380px]:sr-only">{pending ? 'Loading' : 'Load track'}</span>
          </Button>
          {hasTrack && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Eject deck ${letter}`}
                  disabled={pending}
                  onClick={() => {
                    void unload(deck);
                  }}
                >
                  <Eject />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Eject</TooltipContent>
            </Tooltip>
          )}
        </div>
      </header>

      <div className={compact ? 'flex items-end justify-between gap-6 *:flex-1' : 'contents'}>
        <TimeReadout deck={deck} />
        <TrackFacts deck={deck} letter={letter} />
      </div>
      <PositionBar
        deck={deck}
        compact={compact}
        disabled={!hasTrack}
        onSeek={(seconds) => {
          run(engine.seek(deck, seconds), 'Could not seek');
        }}
      />

      {/* Hidden, not removed: held pads and moving records carry on. */}
      <div className={compact ? 'hidden' : 'contents'}>
        <CuePads deck={deck} letter={letter} />
        <LoopControls deck={deck} letter={letter} />
        <KeyControls deck={deck} letter={letter} />

        <Turntable
          deck={deck}
          letter={letter}
          title={track?.info.title ?? ''}
          loaded={hasTrack}
          playing={live.playing}
          onTogglePlay={togglePlay}
        />
      </div>
    </section>
  );
}
