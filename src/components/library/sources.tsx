import { useState, type ComponentType, type ReactNode } from 'react';
import { History, Library, ListOrdered, Package, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import type { Crate } from '@/lib/engine/types';
import type { Source } from '@/lib/library/view';
import { cn } from '@/lib/utils';
import {
  crateName,
  newCrate,
  PREPARE,
  removeCrate,
  renameCrate,
  useCratesStore,
} from '@/stores/crates';
import { useLibraryStore } from '@/stores/library';
import { useTrackDragStore } from '@/stores/track-drag';

interface SourceProps {
  source: Source;
  icon: ComponentType<{ className?: string }>;
  count?: number;
  hint?: string;
  onDone: () => void;
  onRename?: () => void;
  children: ReactNode;
}

/** One list to choose. Tracks can be dropped on the ones that are crates. */
function SourceButton({
  source,
  icon: Icon,
  count,
  hint,
  onDone,
  onRename,
  children,
  ...props
}: SourceProps) {
  const on = useLibraryStore((s) => s.source === source);
  const show = useLibraryStore((s) => s.show);
  const over = useTrackDragStore((s) => s.drag !== null && s.crate === source);
  return (
    <button
      type="button"
      {...props}
      aria-current={on || undefined}
      title={hint}
      data-crate-id={typeof source === 'number' ? source : undefined}
      onClick={() => {
        show(source);
        onDone();
      }}
      onDoubleClick={onRename}
      onKeyDown={(event) => {
        if (event.key === 'F2') onRename?.();
      }}
      className={cn(
        'flex h-9 w-full shrink-0 items-center gap-2 rounded-md border px-2 text-left text-sm transition-colors duration-120',
        over ? 'border-lumen bg-surface-3' : 'border-transparent',
        on ? 'bg-surface-3 text-fg' : 'text-fg-muted hover:bg-surface-2 hover:text-fg',
      )}
    >
      <Icon className={cn('size-4 shrink-0', on && 'text-lumen')} />
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {count !== undefined && count > 0 && (
        <span className="text-xs text-fg-muted tabular-nums">{count}</span>
      )}
    </button>
  );
}

function CrateName({ crate, onDone }: { crate: Crate; onDone: () => void }) {
  return (
    <input
      aria-label="Name of the crate"
      defaultValue={crate.name}
      maxLength={80}
      spellCheck={false}
      ref={(field) => {
        field?.select();
      }}
      onBlur={(event) => {
        renameCrate(crate.id, event.target.value);
        onDone();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') event.currentTarget.value = crate.name;
        if (event.key === 'Escape' || event.key === 'Enter') event.currentTarget.blur();
      }}
      className="h-9 w-full shrink-0 rounded-md border border-lumen/60 bg-bg px-2 text-sm text-fg outline-none"
    />
  );
}

/** The lists on the left: the whole library, what comes next, and the crates. */
export function Sources({ onDone }: { onDone: () => void }) {
  const crates = useCratesStore((s) => s.crates);
  const show = useLibraryStore((s) => s.show);
  const [naming, setNaming] = useState<number | null>(null);
  const prepare = crates.find(({ id }) => id === PREPARE);
  return (
    <nav aria-label="Lists" className="flex w-44 shrink-0 flex-col gap-1 overflow-y-auto">
      <SourceButton source="all" icon={Library} onDone={onDone}>
        All tracks
      </SourceButton>
      {prepare && (
        <SourceButton
          source={PREPARE}
          icon={ListOrdered}
          count={prepare.paths.length}
          hint="Tracks to play next. Drag them here, or press Alt+P in the list."
          onDone={onDone}
        >
          {crateName(prepare)}
        </SourceButton>
      )}
      <SourceButton
        source="history"
        icon={History}
        hint="Tracks that were heard for 30 seconds or more"
        onDone={onDone}
      >
        History
      </SourceButton>
      <div className="mt-1 flex h-8 shrink-0 items-center justify-between pl-2 text-xs text-fg-muted">
        Crates
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="New crate"
          title="New crate"
          onClick={() => {
            void newCrate('New crate').then((id) => {
              if (id === null) return;
              show(id);
              setNaming(id);
            });
          }}
        >
          <Plus />
        </Button>
      </div>
      {crates
        .filter(({ id }) => id !== PREPARE)
        .map((crate) =>
          naming === crate.id ? (
            <CrateName
              key={crate.id}
              crate={crate}
              onDone={() => {
                setNaming(null);
                onDone();
              }}
            />
          ) : (
            <ContextMenu key={crate.id}>
              <ContextMenuTrigger asChild>
                <SourceButton
                  source={crate.id}
                  icon={Package}
                  count={crate.paths.length}
                  hint={crate.name}
                  onDone={onDone}
                  onRename={() => {
                    setNaming(crate.id);
                  }}
                >
                  {crate.name}
                </SourceButton>
              </ContextMenuTrigger>
              <ContextMenuContent
                onCloseAutoFocus={(event) => {
                  // The name field has the focus by then, if that was chosen.
                  event.preventDefault();
                }}
              >
                <ContextMenuItem
                  onSelect={() => {
                    setNaming(crate.id);
                  }}
                >
                  Rename
                </ContextMenuItem>
                <ContextMenuItem
                  onSelect={() => {
                    removeCrate(crate.id);
                  }}
                >
                  Delete
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          ),
        )}
    </nav>
  );
}
