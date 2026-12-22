import { memo, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Check, ChevronDown, ChevronUp, TriangleAlert } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { LibraryTrack } from '@/lib/engine/types';
import { keyFit, tempoFits, type KeyFit, type MixReference } from '@/lib/library/harmony';
import type { SortBy } from '@/lib/library/view';
import { formatKey } from '@/lib/performance/key';
import { formatLength } from '@/lib/format';
import { Cover } from '@/components/cover';
import { cn } from '@/lib/utils';
import { playedTonight, useHistoryStore } from '@/stores/history';
import { loadOnFreeDeck, useLibraryStore } from '@/stores/library';
import { startTrackDrag, useTrackDragStore } from '@/stores/track-drag';
import { useTracksStore } from '@/stores/tracks';
import { useNotationStore } from '@/stores/waveforms';
import { handleListKey } from './list-keys';
import { Stars } from './stars';
import { TrackMenu } from './track-menu';

const ROW_PX = 32;
// Narrow lists do without the album, and then without the genre.
const GRID =
  'grid @max-[1000px]:grid-cols-[2.75rem_minmax(0,3fr)_minmax(0,2fr)_4rem_3.5rem_3.5rem_4.375rem_minmax(0,1.2fr)_7rem] @max-[880px]:grid-cols-[2.75rem_minmax(0,3fr)_minmax(0,2fr)_4rem_3.5rem_3.5rem_4.375rem_7rem] grid-cols-[2.75rem_minmax(0,3fr)_minmax(0,2fr)_4rem_3.5rem_3.5rem_4.375rem_minmax(0,1.2fr)_minmax(0,2fr)_7rem] gap-x-3 px-3';

const GENRE = '@max-[880px]:hidden';
const ALBUM = '@max-[1000px]:hidden';

const COLUMNS: { by: SortBy; title: string; right?: boolean; className?: string }[] = [
  { by: 'title', title: 'Title' },
  { by: 'artist', title: 'Artist' },
  { by: 'bpm', title: 'BPM', right: true },
  { by: 'key', title: 'Key' },
  { by: 'seconds', title: 'Time', right: true },
  { by: 'stars', title: 'Rating' },
  { by: 'genre', title: 'Genre', className: GENRE },
  { by: 'album', title: 'Album', className: ALBUM },
  { by: 'added', title: 'Added', right: true },
];

const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'short' });
const moment = new Intl.DateTimeFormat(undefined, {
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
});
const rowId = (id: number) => `track-${String(id)}`;

function Header() {
  const sort = useLibraryStore((s) => (s.source === 'all' ? s.sort : s.listSort));
  const sortBy = useLibraryStore((s) => s.sortBy);
  const inHistory = useLibraryStore((s) => s.source === 'history');
  return (
    <div
      role="row"
      className={cn(
        GRID,
        // Leaves the same room as the rows below do for their scrollbar.
        'h-8 shrink-0 overflow-hidden border-b border-line text-xs [scrollbar-gutter:stable]',
      )}
    >
      <span role="columnheader">
        <span className="sr-only">Deck</span>
      </span>
      {COLUMNS.map(({ by, title, right, className }) => {
        const on = sort?.by === by;
        const Arrow = sort?.descending ? ChevronDown : ChevronUp;
        return (
          <span
            key={by}
            role="columnheader"
            className={className}
            aria-sort={!on ? 'none' : sort.descending ? 'descending' : 'ascending'}
          >
            <button
              type="button"
              onClick={() => {
                sortBy(by);
              }}
              className={cn(
                'flex h-full w-full items-center gap-1 font-semibold hover:text-fg',
                right && 'justify-end',
                on ? 'text-fg' : 'text-fg-muted',
              )}
            >
              {by === 'added' && inHistory ? 'Played' : title}
              {on && <Arrow className="size-3 text-lumen" aria-hidden />}
            </button>
          </span>
        );
      })}
    </div>
  );
}

const KEY_HINTS = {
  same: 'Same key as deck',
  next: 'One step round the wheel from deck',
  relative: 'Same notes as deck',
};

/** A tempo or key in the list. It is lit in the deck's colour if the track goes with that deck. */
function Fact({ text, deck, hint }: { text: string; deck: number; hint: string | null }) {
  if (hint === null) return <span className="px-1">{text}</span>;
  const letter = deck === 0 ? 'A' : 'B';
  const full = `${hint} ${letter}`;
  return (
    <span
      data-deck-color={letter}
      title={full}
      className="rounded-sm bg-[color-mix(in_oklab,var(--strip-accent)_18%,transparent)] px-1 py-0.5 font-semibold text-[var(--strip-accent)]"
    >
      {text}
      <span className="sr-only">, {full}</span>
    </span>
  );
}

interface RowProps {
  track: LibraryTrack;
  index: number;
  top: number;
  selected: boolean;
  onA: boolean;
  onB: boolean;
  /** Tonight, that is. */
  played: boolean;
  /** A dragged track would land next to this one. */
  drop: 'before' | 'after' | null;
  /** The deck the next two are about. */
  deck: number;
  inKey: KeyFit | null;
  inReach: boolean;
}

/** How a track goes with a deck. It goes with itself as well, which helps nobody. */
function fits(track: LibraryTrack, reference: MixReference | null, loaded: boolean) {
  const { key, bpm } = reference && !loaded ? reference : { key: null, bpm: null };
  return {
    deck: reference?.deck ?? 0,
    inKey: track.key && key && keyFit(track.key, key),
    inReach: track.bpm !== null && bpm !== null && tempoFits(track.bpm, bpm),
  };
}

const Row = memo(function Row({
  track,
  index,
  top,
  selected,
  onA,
  onB,
  played,
  drop,
  deck,
  inKey,
  inReach,
}: RowProps) {
  const select = useLibraryStore((s) => s.select);
  const inHistory = useLibraryStore((s) => s.source === 'history');
  const notation = useNotationStore((s) => s.notation);
  const cell = 'truncate';
  return (
    <div
      role="row"
      id={rowId(track.id)}
      aria-rowindex={index + 2}
      aria-selected={selected}
      data-track-path={track.path}
      title={track.path}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        select(track.id);
        startTrackDrag(track, event.clientX, event.clientY);
      }}
      onContextMenu={() => {
        select(track.id);
      }}
      onDoubleClick={() => {
        loadOnFreeDeck(track.path);
      }}
      style={{ height: ROW_PX, transform: `translateY(${String(top)}px)` }}
      className={cn(
        GRID,
        'group/row absolute inset-x-0 top-0 cursor-default items-center text-sm text-fg-muted select-none',
        selected ? 'bg-surface-3' : 'hover:bg-surface-2',
        drop === 'before' && 'shadow-[inset_0_2px_var(--lumen)]',
        drop === 'after' && 'shadow-[inset_0_-2px_var(--lumen)]',
      )}
    >
      <span role="gridcell" className="flex gap-1 text-xs font-bold">
        {onA && (
          <span data-deck-color="A" className="text-[var(--strip-accent)]">
            A
          </span>
        )}
        {onB && (
          <span data-deck-color="B" className="text-[var(--strip-accent)]">
            B
          </span>
        )}
      </span>
      <span role="gridcell" className="flex min-w-0 items-center gap-2">
        <Cover path={track.path} className="size-7" />
        <span className={cn('truncate', !played && 'text-fg')}>{track.title}</span>
        {played && (
          <Check role="img" aria-label="Played tonight" className="size-3.5 shrink-0 text-ok" />
        )}
      </span>
      <span role="gridcell" className={cell}>
        {track.artist}
      </span>
      <span
        role="gridcell"
        className={cn(cell, '-mx-1 text-right tabular-nums')}
        title={track.unreadable ? 'This file could not be read, so it may not play' : undefined}
      >
        {track.unreadable ? (
          <TriangleAlert
            role="img"
            aria-label="This file could not be read, so it may not play"
            className="mr-1 ml-auto size-3.5 text-warn"
          />
        ) : (
          track.bpm !== null && (
            <Fact
              text={track.bpm.toFixed(1)}
              deck={deck}
              hint={inReach ? 'Can match the tempo of deck' : null}
            />
          )
        )}
      </span>
      <span role="gridcell" className={cn(cell, '-mx-1')}>
        {track.key && (
          <Fact
            text={formatKey(track.key, notation)}
            deck={deck}
            hint={inKey && KEY_HINTS[inKey]}
          />
        )}
      </span>
      <span role="gridcell" className={cn(cell, 'text-right tabular-nums')}>
        {track.seconds !== null && formatLength(track.seconds)}
      </span>
      <span role="gridcell">
        <Stars path={track.path} stars={track.stars} />
      </span>
      <span role="gridcell" className={cn(cell, GENRE)}>
        {track.genre}
      </span>
      <span role="gridcell" className={cn(cell, ALBUM)}>
        {track.album}
      </span>
      <span role="gridcell" className={cn(cell, 'text-right tabular-nums')}>
        {(inHistory ? moment : date).format(track.added * 1000)}
      </span>
    </div>
  );
});

/**
 * The tracks as a table. Only the rows in view exist, so it stays fast with any number of them.
 * While it has the focus, up, down and Enter are its own; every other key plays on.
 */
export function TrackList({
  tracks,
  reference,
  children,
}: {
  tracks: readonly LibraryTrack[];
  /** What the hints are about; `null` if there is nothing to go with. */
  reference: MixReference | null;
  /** Shown below the rows. */
  children?: ReactNode;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const source = useLibraryStore((s) => s.source);
  const plays = useHistoryStore((s) => s.plays);
  const tonight = useMemo(() => playedTonight(plays), [plays]);
  const drop = useTrackDragStore((s) => s.row);
  const selected = useLibraryStore((s) => s.selected);
  const onDecks = useTracksStore(
    useShallow((s) => [0, 1].map((deck) => s.decks[deck]?.track?.info.path)),
  );
  // eslint-disable-next-line react-hooks/incompatible-library -- the app does not use the React compiler
  const rows = useVirtualizer({
    count: tracks.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_PX,
    overscan: 8,
  });
  const at = tracks.findIndex((track) => track.id === selected);
  useEffect(() => {
    if (at >= 0) rows.scrollToIndex(at);
  }, [at, rows]);

  return (
    <div
      ref={grid}
      role="grid"
      tabIndex={0}
      data-keeps-focus
      aria-label="Tracks"
      aria-rowcount={tracks.length + 1}
      aria-activedescendant={at >= 0 ? rowId(selected ?? 0) : undefined}
      onKeyDown={(event) => {
        if (event.target instanceof Element && event.target.closest('button')) return;
        const page = Math.max(1, Math.floor((scroller.current?.clientHeight ?? 0) / ROW_PX) - 1);
        if (event.ctrlKey || !handleListKey(event, tracks, page)) return;
        event.preventDefault();
        // Up and down would move the channel fader as well.
        event.stopPropagation();
      }}
      className="@container flex min-h-0 min-w-0 flex-1 flex-col rounded-md border border-line outline-none focus-visible:border-lumen/60"
    >
      <Header />
      <TrackMenu
        track={tracks[at]}
        onClose={() => {
          grid.current?.focus();
        }}
      >
        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
          <div role="rowgroup" className="relative" style={{ height: rows.getTotalSize() }}>
            {rows.getVirtualItems().map(({ index, start }) => {
              const track = tracks[index];
              return (
                track && (
                  <Row
                    key={track.id}
                    track={track}
                    index={index}
                    top={start}
                    selected={index === at}
                    onA={onDecks[0] === track.path}
                    onB={onDecks[1] === track.path}
                    played={source !== 'history' && tonight.has(track.path)}
                    drop={drop?.path !== track.path ? null : drop.after ? 'after' : 'before'}
                    {...fits(track, reference, onDecks[reference?.deck ?? 0] === track.path)}
                  />
                )
              );
            })}
          </div>
          {children}
        </div>
      </TrackMenu>
    </div>
  );
}
