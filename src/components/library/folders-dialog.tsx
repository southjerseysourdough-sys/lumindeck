import { FolderPlus, RefreshCw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { pickFolder, removeFolder, scanLibrary, useLibraryStore } from '@/stores/library';

interface FoldersDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** The folders the library is made from. */
export function FoldersDialog({ open, onOpenChange }: FoldersDialogProps) {
  const folders = useLibraryStore((s) => s.folders);
  const scanning = useLibraryStore((s) => s.scanning !== null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <header className="flex flex-col gap-1 border-b border-line p-4 pr-14">
          <DialogTitle>Music folders</DialogTitle>
          <DialogDescription>
            The library shows every track in these folders. It never changes your files.
          </DialogDescription>
        </header>
        <ul className="flex min-h-24 flex-col gap-2 overflow-auto p-4">
          {folders.map(({ path, found }) => (
            <li
              key={path}
              className="flex items-center gap-3 rounded-md border border-line bg-surface-2 py-1 pr-1 pl-3"
            >
              <span className="min-w-0 flex-1 truncate text-sm text-fg" title={path}>
                {path}
              </span>
              {!found && <span className="text-xs text-warn">Not connected</span>}
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove ${path} from the library`}
                title="Remove from the library. The files stay."
                onClick={() => {
                  void removeFolder(path);
                }}
              >
                <X />
              </Button>
            </li>
          ))}
          {folders.length === 0 && <li className="text-sm text-fg-muted">No folders yet.</li>}
        </ul>
        <footer className="flex items-center justify-between gap-2 border-t border-line p-4">
          <Button
            variant="ghost"
            disabled={scanning || folders.length === 0}
            onClick={() => {
              void scanLibrary();
            }}
          >
            <RefreshCw className={scanning ? 'animate-spin' : ''} />
            {scanning ? 'Looking for changes' : 'Look for changes'}
          </Button>
          <Button
            onClick={() => {
              void pickFolder();
            }}
          >
            <FolderPlus />
            Add folder
          </Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
