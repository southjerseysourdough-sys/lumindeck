import { FolderPlus, RefreshCw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SettingsFooter, SettingsHeader } from '@/components/shell/settings-page';
import { pickFolder, removeFolder, scanLibrary, useLibraryStore } from '@/stores/library';

/** The folders the library is made from. */
export function FolderSettings() {
  const folders = useLibraryStore((s) => s.folders);
  const scanning = useLibraryStore((s) => s.scanning !== null);
  return (
    <>
      <SettingsHeader title="Music folders">
        <p className="text-sm text-fg-muted">
          The library shows every track in these folders. It never changes your files.
        </p>
      </SettingsHeader>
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
      <SettingsFooter>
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
        <span className="flex-1" />
        <Button
          onClick={() => {
            void pickFolder();
          }}
        >
          <FolderPlus />
          Add folder
        </Button>
      </SettingsFooter>
    </>
  );
}
