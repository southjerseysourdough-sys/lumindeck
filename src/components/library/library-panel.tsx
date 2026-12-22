import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Folder, FolderPlus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { viewTracks } from '@/lib/library/view';
import { pickFolder, useLibraryStore } from '@/stores/library';
import { FoldersDialog } from './folders-dialog';
import { handleListKey } from './list-keys';
import { TrackList } from './track-list';

const count = new Intl.NumberFormat();

function ScanStatus() {
  const scanning = useLibraryStore((s) => s.scanning);
  if (!scanning || scanning.total === 0) return null;
  return (
    <span className="flex items-center gap-2 text-xs text-fg-muted" role="status">
      Reading tracks
      <progress
        aria-label="Reading tracks"
        className="h-1.5 w-28 accent-lumen"
        max={scanning.total}
        value={scanning.done}
      />
      <span className="tabular-nums">
        {count.format(scanning.done)} of {count.format(scanning.total)}
      </span>
    </span>
  );
}

function Empty() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-md border border-dashed border-line-strong p-8 text-center">
      <p className="text-base font-semibold text-fg">Add your music</p>
      <p className="max-w-md text-sm text-fg-muted">
        Choose a folder. Its tracks show up here with their tags, and new ones are found each time
        you start the app.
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

/** Finding a track and putting it on a deck. */
export function LibraryPanel() {
  const all = useLibraryStore((s) => s.tracks);
  const folders = useLibraryStore((s) => s.folders.length);
  const search = useLibraryStore((s) => s.search);
  const setSearch = useLibraryStore((s) => s.setSearch);
  const sort = useLibraryStore((s) => s.sort);
  const [foldersOpen, setFoldersOpen] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const field = useRef<HTMLInputElement>(null);
  // Typing stays smooth with a large library; the list follows a moment later.
  const wanted = useDeferredValue(search);
  const tracks = useMemo(() => viewTracks(all ?? [], wanted, sort), [all, wanted, sort]);

  const focusList = () => panel.current?.querySelector<HTMLElement>('[role="grid"]')?.focus();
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
  }, []);

  return (
    <section
      ref={panel}
      aria-label="Library"
      className="flex min-h-64 flex-1 basis-0 flex-col gap-3 rounded-lg border border-line bg-surface-1 p-3"
    >
      <div className="flex items-center gap-3">
        <label className="flex h-9 w-80 items-center gap-2 rounded-md border border-line bg-bg px-3 focus-within:border-lumen/60">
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
        <span className="text-xs text-fg-muted tabular-nums" aria-live="polite">
          {all && all.length > 0 && (
            <>
              {tracks.length < all.length && `${count.format(tracks.length)} of `}
              {count.format(all.length)} {all.length === 1 ? 'track' : 'tracks'}
            </>
          )}
        </span>
        <div className="flex-1" />
        <ScanStatus />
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
      {all && folders === 0 ? <Empty /> : <TrackList tracks={tracks} />}
      <FoldersDialog open={foldersOpen} onOpenChange={setFoldersOpen} />
    </section>
  );
}
