import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { ToggleGroup } from 'radix-ui';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  canBind,
  COMMAND_IDS,
  COMMANDS,
  DEFAULT_BINDINGS,
  keyName,
  type CommandId,
} from '@/lib/performance/keymap';
import { cn } from '@/lib/utils';
import { readLayout, useKeysStore } from '@/stores/keys';
import { MidiDialog } from './midi-map';

const GROUPS = [...new Set(COMMAND_IDS.map((id) => COMMANDS[id].group))].map((name) => ({
  name,
  ids: COMMAND_IDS.filter((id) => COMMANDS[id].group === name),
}));

/** The key that is being changed. Without `old` the command gets one more. */
interface Change {
  id: CommandId;
  old?: string;
}

function KeyDialog({ tabs }: { tabs: ReactNode }) {
  const [change, setChange] = useState<Change | null>(null);
  const { bindings, layout, bind, unbind, reset, setOpen } = useKeysStore();
  const [pressed, setPressed] = useState<string | null>(null);
  const [news, setNews] = useState('');
  const changed = COMMAND_IDS.some(
    (id) => bindings[id].join(' ') !== DEFAULT_BINDINGS[id].join(' '),
  );

  // The layout can have been switched since the start.
  useEffect(() => {
    void readLayout();
  }, []);

  const startChange = (next: Change | null) => {
    setNews('');
    setChange(next);
  };

  const assign = ({ id, old }: Change, code: string) => {
    const name = keyName(code, layout);
    if (!canBind(code)) {
      setNews(`${name || 'That key'} is needed for other things. Try another one.`);
      return;
    }
    const before = COMMAND_IDS.find((other) => other !== id && bindings[other].includes(code));
    bind(id, code, old);
    setChange(null);
    const lost = before ? ` It was “${COMMANDS[before].name}” until now.` : '';
    setNews(`${name} is now “${COMMANDS[id].name}”.${lost}`);
  };

  // On the way down, before the dialog and its buttons get to see the key.
  const onKeyDownCapture = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (['Shift', 'Escape', 'Tab'].includes(event.key)) return;
    if (change) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) assign(change, event.code);
      return;
    }
    if (event.key === 'Enter') return;
    event.preventDefault();
    if (event.repeat) return;
    if (bindings.help.includes(event.code)) setOpen(false);
    else setPressed(event.code);
  };

  return (
    <DialogContent
      className="w-[min(1000px,calc(100vw-2rem))]"
      onEscapeKeyDown={(event) => {
        if (!change) return;
        event.preventDefault();
        setChange(null);
      }}
      onKeyDownCapture={onKeyDownCapture}
      onKeyUpCapture={(event) => {
        // Space would press the button that has the focus.
        if (event.code === 'Space') event.preventDefault();
        setPressed(null);
      }}
    >
      <header className="flex flex-col gap-1 border-b border-line p-4 pr-14">
        <DialogTitle className="sr-only">Keys</DialogTitle>
        {tabs}
        <DialogDescription>
          They act on the deck named in the top bar, and with Shift on the other one. Ctrl and the
          key of a hot cue clears it. Escape lets go of everything. Click a key to change it.
        </DialogDescription>
      </header>
      <div className="min-h-0 columns-3 gap-6 overflow-auto p-4">
        {GROUPS.map((group) => (
          <section key={group.name} className="mb-4 break-inside-avoid">
            <h3 className="mb-1 px-1.5 text-xs font-semibold text-fg-subtle">{group.name}</h3>
            <ul>
              {group.ids.map((id) => (
                <li
                  key={id}
                  data-pressed={(pressed !== null && bindings[id].includes(pressed)) || undefined}
                  className="group flex min-h-7 items-center gap-1 rounded px-1.5 text-sm text-fg-muted data-pressed:bg-surface-3 data-pressed:text-fg"
                >
                  <span className="flex-1">
                    {change?.id === id ? (
                      <span className="text-lumen">Press a key</span>
                    ) : (
                      COMMANDS[id].name
                    )}
                  </span>
                  {change?.id === id && change.old !== undefined && (
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        if (change.old !== undefined) unbind(id, change.old);
                        startChange(null);
                      }}
                    >
                      Remove
                    </Button>
                  )}
                  {bindings[id].map((code, i) => {
                    const active = change?.id === id && change.old === code;
                    return (
                      <button
                        // The place, not the key: the focus stays when the key changes.
                        key={i}
                        type="button"
                        aria-label={`Change ${keyName(code, layout)}, ${COMMANDS[id].name}`}
                        aria-pressed={active}
                        className={cn(
                          'hit min-w-7 rounded border bg-surface-2 px-1.5 py-0.5 text-center text-xs font-semibold',
                          active
                            ? 'border-lumen text-lumen'
                            : 'border-line-strong text-fg hover:border-fg-subtle',
                        )}
                        onClick={() => {
                          startChange(active ? null : { id, old: code });
                        }}
                      >
                        {keyName(code, layout)}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    aria-label={`Add a key for ${COMMANDS[id].name}`}
                    title="Add a key"
                    className={cn(
                      'hit grid size-5 place-items-center rounded text-fg-subtle hover:text-fg focus-visible:opacity-100',
                      bindings[id].length > 0 && 'opacity-0 group-hover:opacity-100',
                    )}
                    onClick={() => {
                      startChange({ id });
                    }}
                  >
                    <Plus className="size-3.5" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <footer className="flex items-center gap-3 border-t border-line p-4">
        <Button
          variant="ghost"
          disabled={!changed}
          onClick={() => {
            reset();
            startChange(null);
          }}
        >
          Reset to defaults
        </Button>
        <p role="status" className="flex-1 text-sm text-fg-muted">
          {news}
        </p>
        <Button
          onClick={() => {
            setOpen(false);
          }}
        >
          Done
        </Button>
      </footer>
    </DialogContent>
  );
}

/** What the keys and the controls of a MIDI controller do, and the place to change it. */
export function KeyMap() {
  const open = useKeysStore((s) => s.open);
  const setOpen = useKeysStore((s) => s.setOpen);
  const [view, setView] = useState<'keys' | 'midi'>('keys');
  const tabs = (
    <ToggleGroup.Root
      type="single"
      value={view}
      onValueChange={(value) => {
        if (value === 'keys' || value === 'midi') setView(value);
      }}
      aria-label="What to map"
      className="flex gap-1 self-start rounded-md bg-surface-2 p-1"
    >
      {(
        [
          ['keys', 'Keyboard'],
          ['midi', 'MIDI controller'],
        ] as const
      ).map(([value, name]) => (
        <ToggleGroup.Item
          key={value}
          value={value}
          className="rounded px-3 py-1 text-sm font-semibold text-fg-muted hover:text-fg data-[state=on]:bg-surface-3 data-[state=on]:text-fg"
        >
          {name}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {open && (view === 'keys' ? <KeyDialog tabs={tabs} /> : <MidiDialog tabs={tabs} />)}
    </Dialog>
  );
}
