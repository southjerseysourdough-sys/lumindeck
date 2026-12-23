import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  bind,
  canBind,
  COMMAND_IDS,
  DEFAULT_BINDINGS,
  keyName,
  unbind,
  type Bindings,
  type CommandId,
} from '@/lib/performance/keymap';

interface KeysState {
  bindings: Bindings;
  /** What the keys of this keyboard have printed on them. */
  layout: ReadonlyMap<string, string>;
  bind: (id: CommandId, code: string, old?: string) => void;
  unbind: (id: CommandId, code: string) => void;
  reset: () => void;
}

/** The saved keys, as far as this version knows the commands. New commands get their own keys. */
function readBindings(saved: unknown): Bindings {
  const found = (saved as { bindings?: Partial<Record<string, unknown>> | null } | null)?.bindings;
  if (typeof found !== 'object' || found === null) return DEFAULT_BINDINGS;
  const read = (id: CommandId) => {
    const keys = found[id];
    return Array.isArray(keys)
      ? keys.filter((key): key is string => typeof key === 'string' && canBind(key))
      : null;
  };
  const taken = new Set(COMMAND_IDS.flatMap((id) => read(id) ?? []));
  const next: Record<CommandId, readonly string[]> = { ...DEFAULT_BINDINGS };
  for (const id of COMMAND_IDS) {
    next[id] = read(id) ?? DEFAULT_BINDINGS[id].filter((key) => !taken.has(key));
  }
  return next;
}

/** What these had until 1.0.1. The arrows scratch since then. */
const OLD_ARROWS: Partial<Record<CommandId, string>> = {
  jumpBack: 'ArrowLeft',
  jumpAhead: 'ArrowRight',
  faderUp: 'ArrowUp',
  faderDown: 'ArrowDown',
};

/** Keys saved by 1.0.1 or before: a command that was never changed gets its new key. */
function freeArrows(saved: unknown): unknown {
  const found = (saved as { bindings?: unknown } | null)?.bindings;
  if (typeof found !== 'object' || found === null) return saved;
  const bindings = Object.entries(found).filter(([id, keys]) => {
    const old = OLD_ARROWS[id as CommandId];
    return !(old && Array.isArray(keys) && keys.length === 1 && keys[0] === old);
  });
  return { bindings: Object.fromEntries(bindings) };
}

export const useKeysStore = create<KeysState>()(
  persist(
    (set) => ({
      bindings: DEFAULT_BINDINGS,
      layout: new Map(),
      bind: (id, code, old) => {
        set((s) => ({ bindings: bind(s.bindings, id, code, old) }));
      },
      unbind: (id, code) => {
        set((s) => ({ bindings: unbind(s.bindings, id, code) }));
      },
      reset: () => {
        set({ bindings: DEFAULT_BINDINGS });
      },
    }),
    {
      name: 'keys',
      version: 1,
      migrate: (saved, version) => (version < 1 ? freeArrows(saved) : saved) as KeysState,
      partialize: ({ bindings }) => ({ bindings }),
      merge: (saved, state) => ({ ...state, bindings: readBindings(saved) }),
    },
  ),
);

export interface KeyLabel {
  /** What is printed on the keys of the command. */
  names: string[];
  /** For the end of a tooltip, as in " (Q)". */
  hint: string;
  /** For `aria-keyshortcuts`. */
  aria: string | undefined;
}

/** How to name the keys of each command, kept up to date when they are changed. */
export function useKeyLabels(): (id: CommandId) => KeyLabel {
  const bindings = useKeysStore((s) => s.bindings);
  const layout = useKeysStore((s) => s.layout);
  return (id) => {
    const codes = bindings[id];
    const names = codes.map((code) => keyName(code, layout));
    return {
      names,
      hint: names.length > 0 ? ` (${names.join(' or ')})` : '',
      aria:
        codes.map((code, i) => (code.startsWith('Arrow') ? code : (names[i] ?? ''))).join(' ') ||
        undefined,
    };
  };
}

/** Asks the browser for the keyboard layout. Not every one has it; then the US names are used. */
export async function readLayout(): Promise<void> {
  const { keyboard } = navigator as {
    keyboard?: { getLayoutMap?: () => Promise<ReadonlyMap<string, string>> };
  };
  const layout = await keyboard?.getLayoutMap?.().catch(() => undefined);
  if (layout) useKeysStore.setState({ layout: new Map(layout) });
}
