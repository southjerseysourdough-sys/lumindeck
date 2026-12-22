import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Folder, FolderPlus, ListFilter, Pause, Play, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { LibraryTrack, ScanProgress } from '@/lib/engine/types';
import { countFilters, filterTracks } from '@/lib/library/filter';
import { asRows, inOrder, viewTracks } from '@/lib/library/view';
import { pauseAnalysis, pickFolder, useLibraryStore } from '@/stores/library';
import { useCratesStore } from '@/stores/crates';
import { useHistoryStore } from '@/stores/history';
import { useMixReference } from '@/stores/mix-reference';
import { FilterRow } from './filter-row';
import { FitsDeck } from './fits-deck';
import { FoldersDialog } from './folders-dialog';
import { handleListKey } from './list-keys';
import { Sources } from './sources';
import { TrackList } from './track-list';

const count = new Intl.NumberFormat();
const NONE: readonly LibraryTrack[] = [];

/** What the library is busy with. Reading comes first, because it finds what to analyse. */
function Status() {
  const scanning = useLibraryStore((s) => s.scanning);
  return scanning && scanning.total > 0 ? <ScanStatus {...scanning} /> : <AnalysisStatus />;
}

function AnalysisStatus() {
  const analysing = useLibraryStore((s) => s.analysing);
  const paused = useLibraryStore((s) => s.paused);
  if (!analysing) return null;
  const { done, total } = analysing;
  const label = paused ? 'Analyse the rest' : 'Pause the analysis';
  return (
    <span
      className="flex min-w-0 items-center gap-2 text-xs whitespace-nowrap text-fg-muted"
      role="status"
    >
      {paused ? (
        <span className="tabular-nums">
          Analysis paused, {count.format(total - done)} {total - done === 1 ? 'track' : 'tracks'}{' '}
          left
        </span>
      ) : (
        <>
          Finding BPM and key
          <progress
            aria-label="Finding BPM and key"
            className="h-1.5 w-28 min-w-6 appearance-none overflow-hidden rounded-full bg-surface-3 [&::-webkit-progress-bar]:bg-surface-3 [&::-webkit-progress-value]:bg-lumen"
            max={total}
            value={done}
          />
          <span className="tabular-nums">
            {count.format(done)} of {count.format(total)}
          </span>
        </>
      )}
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        title={label}
        onClick={() => {
          void pauseAnalysis(!paused);
        }}
      >
        {paused ? <Play /> : <Pause />}
      </Button>
    </span>
  );
}

function ScanStatus({ done, total }: ScanProgress) {
  return (
    <span
      className="flex min-w-0 items-center gap-2 text-xs whitespace-nowrap text-fg-muted"
      role="status"
    >
      Reading tracks
      <progress
        aria-label="Reading tracks"
        className="h-1.5 w-28 min-w-6 appearance-none overflow-hidden rounded-full bg-surface-3 [&::-webkit-progress-bar]:bg-surface-3 [&::-webkit-progress-value]:bg-lumen"
        max={total}
        value={done}
      />
      <span className="tabular-nums">
        {count.format(done)} of {count.format(total)}
      </span>
    </span>
  );
}

function Empty() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-md border border-dashed border-line-strong p-8 text-center">
      <p className="text-base font-semibold text-fg">Add your music</p>
      <p className="max-w-md text-sm text-fg-muted">
        Choose a folder. Its tracks show up here with their tags, and so does whatever you add to it
        later.
      </p>
      <Button
        onClick={() => {
          void pickFolder();
        }}
      >
        <FolderPlus />
        Add folder
      </Button>
    </div>
  );
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="p-6 text-center text-sm text-fg-muted">{children}</p>;
}

function NoMatch({ filtered, onClear }: { filtered: boolean; onClear: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 p-6 text-center text-sm text-fg-muted">
      <span>
        No track matches.
        {filtered && ' Filters for BPM and key leave out tracks that do not have one yet.'}
      </span>
      {filtered && (
        <Button variant="outline" onClick={onClear}>
          Clear filters
        </Button>
      )}
    </div>
  );
}

/** Finding a track and putting it on a deck. */
export function LibraryPanel() {
  const all = useLibraryStore((s) => s.tracks);
  const folders = useLibraryStore((s) => s.folders.length);
  const search = useLibraryStore((s) => s.search);
  const setSearch = useLibraryStore((s) => s.setSearch);
  const source = useLibraryStore((s) => s.source);
  const sort = useLibraryStore((s) => (s.source === 'all' ? s.sort : s.listSort));
  const plays = useHistoryStore((s) => s.plays);
  const paths = useCratesStore((s) => s.crates.find(({ id }) => id === source)?.paths);
  const filters = useLibraryStore((s) => s.filters);
  const clearFilters = useLibraryStore((s) => s.clearFilters);
  const filtersOpen = useLibraryStore((s) => s.filtersOpen);
  const toggleFilters = useLibraryStore((s) => s.toggleFilters);
  const reference = useMixReference();
  const filtersOn = countFilters(filters);
  const [foldersOpen, setFoldersOpen] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const listed = useMemo(() => {
    if (source === 'history') return asRows(all ?? NONE, plays);
    return paths ? inOrder(all ?? NONE, paths) : (all ?? NONE);
  }, [all, source, plays, paths]);
  const away = paths && all ? paths.length - listed.length : 0;
  // Typing stays smooth with a large library; the list follows a moment later.
  const wanted = useDeferredValue(search);
  const wantedFilters = useDeferredValue(filters);
  const wantedReference = useDeferredValue(reference);
  const tracks = useMemo(
    () => viewTracks(filterTracks(listed, wantedFilters, wantedReference), wanted, sort),
    [listed, wantedFilters, wantedReference, wanted, sort],
  );

  const focusList = useCallback(() => {
    panel.current?.querySelector<HTMLElement>('[role="grid"]')?.focus();
  }, []);
  useEffect(() => {
    focusList();
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.code !== 'KeyF') return;
      // The page's own search would only find the rows in view.
      event.preventDefault();
      field.current?.select();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [focusList]);

  return (
    <section
      ref={panel}
      aria-label="Library"
      className="flex min-h-64 flex-1 basis-0 flex-col gap-3 rounded-lg border border-line bg-surface-1 p-3"
    >
      <div className="flex items-center gap-3">
        <label className="flex h-9 w-80 min-w-40 items-center gap-2 rounded-md border border-line bg-bg px-3 focus-within:border-lumen/60">
          <Search className="size-4 shrink-0 text-fg-muted" aria-hidden />
          <input
            ref={field}
            type="search"
            aria-label="Search the library"
            title="Ctrl+F"
            placeholder="Title, artist, album or genre"
            spellCheck={false}
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setSearch('');
                focusList();
              } else if (
                ['ArrowUp', 'ArrowDown', 'Enter'].includes(event.key) &&
                handleListKey(event, tracks, 1)
              ) {
                event.preventDefault();
              }
            }}
            className="min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-fg-subtle"
          />
        </label>
        <span className="text-xs whitespace-nowrap text-fg-muted tabular-nums" aria-live="polite">
          {listed.length > 0 && (
            <>
              {tracks.length < listed.length && `${count.format(tracks.length)} of `}
              {count.format(listed.length)} {listed.length === 1 ? 'track' : 'tracks'}
            </>
          )}
          {away > 0 && (
            <span title="Their folder was removed, or its drive is not connected. They keep their place.">
              {listed.length > 0 && ', '}
              {count.format(away)} not here now
            </span>
          )}
        </span>
        <div className="flex-1" />
        <Status />
        <FitsDeck reference={reference} />
        <Button
          variant="outline"
          className={cn('h-9', filtersOn > 0 && 'border-lumen/60 text-lumen-bright')}
          aria-expanded={filtersOpen}
          onClick={toggleFilters}
        >
          <ListFilter />
          Filters {filtersOn > 0 && <span className="tabular-nums">{filtersOn}</span>}
        </Button>
        <Button
          variant="outline"
          className="h-9"
          onClick={() => {
            setFoldersOpen(true);
          }}
        >
          <Folder />
          Folders
        </Button>
      </div>
      {filtersOpen && <FilterRow tracks={listed} onDone={focusList} />}
      {all && folders === 0 ? (
        <Empty />
      ) : (
        <div className="flex min-h-0 flex-1 gap-3">
          <Sources onDone={focusList} />
          <TrackList tracks={tracks} reference={wantedReference}>
            {paths?.length === 0 && (
              <Hint>Nothing in here yet. Drag tracks from the list onto its name on the left.</Hint>
            )}
            {source === 'history' && plays.length === 0 && (
              <Hint>
                Nothing played yet. Tracks show up here once they were heard for 30 seconds.
              </Hint>
            )}
            {listed.length > 0 && tracks.length === 0 && (
              <NoMatch
                filtered={filtersOn > 0 || filters.fitsKey || filters.fitsTempo}
                onClear={clearFilters}
              />
            )}
          </TrackList>
        </div>
      )}
      <FoldersDialog open={foldersOpen} onOpenChange={setFoldersOpen} />
    </section>
  );
}
