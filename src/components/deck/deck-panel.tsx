import { open } from '@tauri-apps/plugin-dialog';
import { Eject, FolderOpen, Loader2, Pause, Play, SkipBack } from 'lucide-react';
import { toast } from 'sonner';
import { useShallow } from 'zustand/react/shallow';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { AUDIO_EXTENSIONS, engine, errorMessage } from '@/lib/engine/client';
import { formatChannels, formatRate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useEngineStore } from '@/stores/engine';
import { usePerformanceStore } from '@/stores/performance';
import { useTracksStore } from '@/stores/tracks';
import { Platter } from './platter';
import { PositionBar } from './position-bar';
import { TimeReadout } from './time-readout';
import { Turntable } from './turntable';

/** Decks drawn as a turntable. Deck B joins once the owner has approved the look. */
const GEAR_DECKS = [0];

const DECK_LETTERS = ['A', 'B', 'C', 'D'];
const EMPTY_DECK = { track: null, pending: false } as const;

function run(action: Promise<unknown>, failure: string) {
  action.catch((error: unknown) => {
    toast.error(failure, { description: errorMessage(error) });
  });
}

export function DeckPanel({ deck }: { deck: number }) {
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
        playing: d?.playing ?? false,
        decoding: d?.loading ?? false,
      };
    }),
  );

  const gear = GEAR_DECKS.includes(deck);
  const hasTrack = track?.trackId === live.trackId;
  const focused = usePerformanceStore((s) => s.focusDeck === deck);
  const setFocus = usePerformanceStore((s) => s.setFocus);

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
        '@container min-w-0 flex flex-col gap-4 rounded-lg border bg-surface-1 p-4 transition-[border-color,box-shadow] duration-120',
        focused
          ? 'border-[var(--strip-accent)] shadow-[0_0_0_1px_var(--strip-accent)]'
          : 'border-line',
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
        {focused && <span className="sr-only">Keyboard focus deck</span>}
        <div className="min-w-0 flex-1">
          {track ? (
            <>
              <h2 className="truncate text-base font-semibold text-fg" title={track.info.path}>
                {track.info.title || 'Untitled'}
              </h2>
              <p className="truncate text-xs text-fg-muted">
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
              <p className="text-xs text-fg-subtle">Drop an audio file here.</p>
            </>
          )}
        </div>
        <div className="flex gap-2">
          {gear && hasTrack && (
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

      <TimeReadout deck={deck} />
      <PositionBar
        deck={deck}
        disabled={!hasTrack}
        onSeek={(seconds) => {
          run(engine.seek(deck, seconds), 'Could not seek');
        }}
      />

      {gear ? (
        <Turntable
          deck={deck}
          letter={letter}
          title={track?.info.title ?? ''}
          loaded={hasTrack}
          playing={live.playing}
          onTogglePlay={togglePlay}
        />
      ) : (
        <>
          <div className="flex justify-center py-1">
            <Platter deck={deck} loaded={hasTrack} />
          </div>

          <div className="flex items-center gap-3">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Return to start"
                  disabled={!hasTrack}
                  onClick={returnToStart}
                  className="flex size-14 items-center justify-center rounded-full border border-line-strong bg-surface-2 text-fg transition-colors duration-120 hover:bg-surface-3 disabled:opacity-40"
                >
                  <SkipBack className="size-6" />
                </button>
              </TooltipTrigger>
              <TooltipContent>Return to start</TooltipContent>
            </Tooltip>
            <button
              type="button"
              aria-label={live.playing ? 'Pause' : 'Play'}
              aria-pressed={live.playing}
              disabled={!hasTrack}
              onClick={togglePlay}
              className={cn(
                'flex size-14 items-center justify-center rounded-full border transition-colors duration-120 disabled:opacity-40',
                live.playing
                  ? 'border-transparent bg-[var(--strip-accent)] text-primary-foreground'
                  : 'border-line-strong bg-surface-2 text-fg hover:bg-surface-3',
              )}
            >
              {live.playing ? (
                <Pause className="size-6" />
              ) : (
                <Play className="size-6 translate-x-px" />
              )}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
