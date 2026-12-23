import type { ComponentType } from 'react';
import { AudioLines, Disc3, Folder, Keyboard, Palette, SlidersVertical } from 'lucide-react';
import { Tabs } from 'radix-ui';
import { FolderSettings } from '@/components/library/folder-settings';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { useSettingsStore, type SettingsPage } from '@/stores/settings';
import { AudioSettings } from './audio-settings';
import { DisplaySettings } from './display-settings';
import { KeySettings } from './key-map';
import { MidiSettings } from './midi-map';
import { PlatterSettings } from './platter-settings';

const PAGES: { id: SettingsPage; name: string; icon: typeof Disc3; Page: ComponentType }[] = [
  { id: 'sound', name: 'Sound', icon: AudioLines, Page: AudioSettings },
  { id: 'platters', name: 'Platters', icon: Disc3, Page: PlatterSettings },
  { id: 'keys', name: 'Keybindings', icon: Keyboard, Page: KeySettings },
  { id: 'midi', name: 'MIDI controller', icon: SlidersVertical, Page: MidiSettings },
  { id: 'folders', name: 'Music folders', icon: Folder, Page: FolderSettings },
  { id: 'display', name: 'Display', icon: Palette, Page: DisplaySettings },
];

/** Everything that can be set, a page for each subject. */
export function Settings() {
  const { open, page, show, close } = useSettingsStore();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="h-[min(740px,calc(100vh-2rem))] w-[min(1100px,calc(100vw-2rem))]"
      >
        <Tabs.Root
          orientation="vertical"
          value={page}
          onValueChange={(next) => {
            const found = PAGES.find(({ id }) => id === next);
            if (found) show(found.id);
          }}
          className="flex min-h-0 flex-1"
        >
          <div className="flex w-44 shrink-0 flex-col gap-3 border-r border-line p-3">
            <DialogTitle className="px-2 pt-1">Settings</DialogTitle>
            <Tabs.List aria-label="Pages" className="flex flex-col gap-1">
              {PAGES.map(({ id, name, icon: Icon }) => (
                <Tabs.Trigger
                  key={id}
                  value={id}
                  className="flex h-9 items-center gap-2.5 rounded-md px-2 text-left text-sm text-fg-muted transition-colors duration-120 hover:text-fg data-[state=active]:bg-surface-3 data-[state=active]:font-semibold data-[state=active]:text-fg"
                >
                  <Icon className="size-4 shrink-0" aria-hidden />
                  {name}
                </Tabs.Trigger>
              ))}
            </Tabs.List>
          </div>
          {PAGES.map(({ id, Page }) => (
            <Tabs.Content
              key={id}
              value={id}
              // The page has controls of its own to go to.
              tabIndex={-1}
              className="min-w-0 flex-1 flex-col outline-none data-[state=active]:flex"
            >
              <Page />
            </Tabs.Content>
          ))}
        </Tabs.Root>
      </DialogContent>
    </Dialog>
  );
}
