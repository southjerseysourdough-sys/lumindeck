import type { ReactNode } from 'react';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import type { LibraryTrack } from '@/lib/engine/types';
import { playRow } from '@/lib/library/view';
import {
  addToCrate,
  crateName,
  newCrate,
  PREPARE,
  removeFromCrate,
  togglePrepare,
  useCratesStore,
} from '@/stores/crates';
import { forgetPlay } from '@/stores/history';
import { loadOnDeck, rateTrack, useLibraryStore } from '@/stores/library';

function Items({ track }: { track: LibraryTrack }) {
  const crates = useCratesStore((s) => s.crates);
  const source = useLibraryStore((s) => s.source);
  const prepared = crates.some(({ id, paths }) => id === PREPARE && paths.includes(track.path));
  const here = crates.find(({ id }) => id === source);
  const others = crates.filter(({ id }) => id !== PREPARE && id !== source);
  return (
    <>
      {[0, 1].map((deck) => (
        <ContextMenuItem
          key={deck}
          onSelect={() => {
            loadOnDeck(deck, track.path);
          }}
        >
          Load on deck {deck === 0 ? 'A' : 'B'}
        </ContextMenuItem>
      ))}
      <ContextMenuSeparator />
      <ContextMenuSub>
        <ContextMenuSubTrigger>Rating</ContextMenuSubTrigger>
        <ContextMenuSubContent>
          {[5, 4, 3, 2, 1, 0].map((stars) => (
            <ContextMenuItem
              key={stars}
              onSelect={() => {
                void rateTrack(track.path, stars);
              }}
            >
              {stars === 0 ? (
                'No rating'
              ) : (
                <span aria-label={`${String(stars)} stars`} className="text-lumen">
                  {'★'.repeat(stars)}
                </span>
              )}
              <ContextMenuShortcut>Alt+{stars}</ContextMenuShortcut>
            </ContextMenuItem>
          ))}
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuSeparator />
      {here?.id !== PREPARE && (
        <ContextMenuItem
          onSelect={() => {
            togglePrepare(track.path);
          }}
        >
          {prepared ? 'Remove from Prepare' : 'Add to Prepare'}
          <ContextMenuShortcut>Alt+P</ContextMenuShortcut>
        </ContextMenuItem>
      )}
      <ContextMenuSub>
        <ContextMenuSubTrigger>Add to crate</ContextMenuSubTrigger>
        <ContextMenuSubContent>
          {others.map((crate) => (
            <ContextMenuItem
              key={crate.id}
              disabled={crate.paths.includes(track.path)}
              onSelect={() => {
                addToCrate(crate.id, track.path);
              }}
            >
              {crateName(crate)}
            </ContextMenuItem>
          ))}
          {others.length > 0 && <ContextMenuSeparator />}
          <ContextMenuItem
            onSelect={() => {
              void newCrate('New crate', [track.path]);
            }}
          >
            New crate
          </ContextMenuItem>
        </ContextMenuSubContent>
      </ContextMenuSub>
      {source === 'history' && (
        <ContextMenuItem
          onSelect={() => {
            void forgetPlay(playRow(track.id));
          }}
        >
          Remove from the history
          <ContextMenuShortcut>Del</ContextMenuShortcut>
        </ContextMenuItem>
      )}
      {here && (
        <ContextMenuItem
          onSelect={() => {
            removeFromCrate(here.id, track.path);
          }}
        >
          Remove from {crateName(here)}
          <ContextMenuShortcut>Del</ContextMenuShortcut>
        </ContextMenuItem>
      )}
    </>
  );
}

/** What can be done with the selected track, on a right-click on its row. */
export function TrackMenu({
  track,
  onClose,
  children,
}: {
  track: LibraryTrack | undefined;
  /** Takes the focus back. */
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <ContextMenu>
      <ContextMenuTrigger
        asChild
        onContextMenu={(event) => {
          const onRow = event.target instanceof Element && event.target.closest('[role="row"]');
          if (!onRow) event.preventDefault();
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClose();
        }}
      >
        {track && <Items track={track} />}
      </ContextMenuContent>
    </ContextMenu>
  );
}
