import { useEffect, useEffectEvent, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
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
import { useSettingsStore } from '@/stores/settings';
import { SettingsFooter, SettingsHeader } from './settings-page';

/** They go from page to page while the list of pages has the focus. */
const TAB_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', ' '];

const GROUPS = [...new Set(COMMAND_IDS.map((id) => COMMANDS[id].group))].map((name) => ({
  name,
  ids: COMMAND_IDS.filter((id) => COMMANDS[id].group === name),
}));

/** The key that is being changed. Without `old` the command gets one more. */
interface Change {
  id: CommandId;
  old?: string;
}

/** What the keys do, and the place to change them. */
export function KeySettings() {
  const close = useSettingsStore((s) => s.close);
  const [change, setChange] = useState<Change | null>(null);
  const { bindings, layout, bind, unbind, reset } = useKeysStore();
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

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === 'Escape' && change) {
      event.preventDefault();
      event.stopPropagation();
      setChange(null);
      return;
    }
    if (['Shift', 'Escape', 'Tab'].includes(event.key)) return;
    if (change) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) assign(change, event.code);
      return;
    }
    if (event.key === 'Enter') return;
    const onTabs = event.target instanceof Element && event.target.closest('[role="tablist"]');
    if (onTabs && TAB_KEYS.includes(event.key)) return;
    event.preventDefault();
    if (event.repeat) return;
    if (bindings.help.includes(event.code)) close();
    else setPressed(event.code);
  });

  // On the way down, before the dialog and its buttons get to see the key.
  useEffect(() => {
    const onKeyUp = (event: KeyboardEvent) => {
      // Space would press the button that has the focus.
      if (event.code === 'Space') event.preventDefault();
      setPressed(null);
    };
    const down = (event: KeyboardEvent) => {
      onKeyDown(event);
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, []);

  return (
    <>
      <SettingsHeader title="Keybindings">
        <p className="text-sm text-fg-muted">
          Click a key to change it, or the plus to add one. Keys act on the deck named in the top
          bar, and with Shift on the other one. Ctrl and the key of a hot cue clears it. Escape lets
          go of everything.
        </p>
      </SettingsHeader>
      <div className="min-h-0 overflow-auto p-4">
        <div className="columns-3 gap-6">
          {GROUPS.map((group) => (
            <section key={group.name} className="mb-4 break-inside-avoid">
              <h4 className="mb-1 px-1.5 text-xs font-semibold text-fg-subtle">{group.name}</h4>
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
      </div>
      <SettingsFooter>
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
        <Button onClick={close}>Done</Button>
      </SettingsFooter>
    </>
  );
}
