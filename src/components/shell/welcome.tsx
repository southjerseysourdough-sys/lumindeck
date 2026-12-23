import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { FolderPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Choice, ChoiceGroup } from '@/components/ui/choice';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { engine, errorMessage } from '@/lib/engine/client';
import type { OutputDevice } from '@/lib/engine/types';
import type { CommandId } from '@/lib/performance/keymap';
import { slideIn } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { useEngineStore } from '@/stores/engine';
import { useKeyLabels } from '@/stores/keys';
import { pickFolder, useLibraryStore } from '@/stores/library';
import { applyOutput } from '@/stores/output';
import { useSettingsStore } from '@/stores/settings';
import { useWelcomeStore } from '@/stores/welcome';

/** Where the sound comes out. A choice counts at once: nothing is playing yet. */
function SoundStep() {
  const config = useEngineStore((s) => s.appInfo?.output.config);
  const running = useEngineStore((s) => s.appInfo?.output.info?.device);
  const [devices, setDevices] = useState<OutputDevice[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    let cancelled = false;
    engine
      .listOutputDevices()
      .then((found) => {
        if (!cancelled) setDevices(found);
      })
      .catch((error: unknown) => {
        if (!cancelled) setProblem(errorMessage(error));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!config) return null;
  const choose = (device: string | null) => {
    setApplying(true);
    setProblem(null);
    applyOutput({ ...config, device })
      .then(setProblem)
      .catch((error: unknown) => {
        setProblem(errorMessage(error));
      })
      .finally(() => {
        setApplying(false);
      });
  };
  return (
    <>
      <ChoiceGroup legend="Play through">
        <div className="flex flex-col gap-2">
          <Choice
            group="welcome-device"
            checked={config.device === null}
            disabled={applying}
            onSelect={() => {
              choose(null);
            }}
            title="Windows default"
            detail={devices?.find((d) => d.isDefault)?.name ?? running}
          />
          {devices?.map((d) => (
            <Choice
              key={d.id}
              group="welcome-device"
              checked={config.device === d.id}
              disabled={applying}
              onSelect={() => {
                choose(d.id);
              }}
              title={d.name}
            />
          ))}
        </div>
      </ChoiceGroup>
      {problem && (
        <p role="alert" className="text-sm text-danger">
          Could not switch: {problem}
        </p>
      )}
    </>
  );
}

function MusicStep() {
  const folders = useLibraryStore((s) => s.folders);
  const count = useLibraryStore((s) => s.tracks?.length ?? 0);
  const scanning = useLibraryStore((s) => s.scanning !== null);
  return (
    <>
      {folders.length > 0 && (
        <ul className="flex flex-col gap-2">
          {folders.map(({ path }) => (
            <li
              key={path}
              title={path}
              className="truncate rounded-md border border-line bg-surface-2 px-3 py-2 text-sm text-fg"
            >
              {path}
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-4">
        <Button
          variant={folders.length > 0 ? 'secondary' : 'default'}
          onClick={() => {
            void pickFolder();
          }}
        >
          <FolderPlus />
          {folders.length > 0 ? 'Add another folder' : 'Add folder'}
        </Button>
        <p role="status" className="text-sm text-fg-muted tabular-nums">
          {folders.length > 0 &&
            (scanning
              ? 'Looking through it…'
              : `${String(count)} ${count === 1 ? 'track' : 'tracks'}`)}
        </p>
      </div>
      <p className="text-sm text-fg-muted">
        You can also drop single files on a deck, and add folders later.
      </p>
    </>
  );
}

/** Of several commands in one line, the first key of each. */
const FIRST_KEYS: { ids: [CommandId, ...CommandId[]]; what: string }[] = [
  { ids: ['library'], what: 'Open the library, to load tracks' },
  { ids: ['play'], what: 'Play or pause' },
  { ids: ['cue'], what: 'Set the cue, or go back to it' },
  { ids: ['sync'], what: 'Match tempo and beat to the other deck' },
  {
    ids: ['scratchBack', 'scratchForward'],
    what: 'Scratch: hold to pull the record back or push it ahead, let go and it comes back',
  },
  { ids: ['cut'], what: 'Cut with the crossfader, while held' },
  { ids: ['swapFocus'], what: 'Give the keys to the other deck' },
  { ids: ['help'], what: 'See and change all keys' },
];

function KeysStep() {
  const keys = useKeyLabels();
  return (
    <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm">
      {FIRST_KEYS.map(({ ids, what }) => (
        <div key={ids[0]} className="contents">
          <dt className="flex justify-end gap-1">
            {(ids.length > 1
              ? ids.flatMap((id) => keys(id).names.slice(0, 1))
              : keys(ids[0]).names
            ).map((name) => (
              <kbd
                key={name}
                className="min-w-7 rounded border border-line-strong bg-surface-2 px-1.5 py-0.5 text-center font-sans text-xs font-semibold text-fg"
              >
                {name}
              </kbd>
            ))}
          </dt>
          <dd className="text-fg-muted">{what}</dd>
        </div>
      ))}
    </dl>
  );
}

const STEPS: { title: string; text: ReactNode; Step: ComponentType }[] = [
  {
    title: 'Where should the sound come out?',
    text: 'You can change this at any time in the settings.',
    Step: SoundStep,
  },
  {
    title: 'Where is your music?',
    text: 'Choose a folder. Its tracks fill the library, and the files themselves are never changed.',
    Step: MusicStep,
  },
  {
    title: 'Everything works with the mouse, and faster with keys',
    text: 'They act on the deck with the bright frame, and with Shift on the other one.',
    Step: KeysStep,
  },
];

function Steps() {
  const close = useWelcomeStore((s) => s.close);
  const name = useEngineStore((s) => s.appInfo?.name);
  const showSettings = useSettingsStore((s) => s.show);
  const [at, setAt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const go = (next: number) => {
    flushSync(() => {
      setAt(next);
    });
    // The button that was pressed can be gone, and this way a screen reader reads the new step.
    heading.current?.focus();
  };
  const step = STEPS[at];
  if (!step) return null;
  const last = at === STEPS.length - 1;
  const { title, text, Step } = step;
  return (
    <>
      <div key={at} ref={slideIn} className="flex min-h-0 flex-1 flex-col">
        <header className="flex flex-col gap-1 p-6 pr-14 pb-4">
          <p className="text-xs font-semibold tracking-wider text-lumen uppercase">
            {at === 0
              ? `Welcome to ${name ?? ''}`
              : `Step ${String(at + 1)} of ${String(STEPS.length)}`}
          </p>
          <DialogTitle ref={heading} tabIndex={-1} className="outline-none">
            {title}
          </DialogTitle>
          <DialogDescription>{text}</DialogDescription>
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto px-6 pt-1 pb-6">
          <Step />
        </div>
      </div>
      <footer className="flex items-center gap-2 border-t border-line p-4">
        <div className="flex gap-1.5 px-2" aria-hidden>
          {STEPS.map((s, i) => (
            <span
              key={s.title}
              className={cn(
                'h-1.5 rounded-full transition-all duration-180',
                i === at ? 'w-5 bg-lumen' : 'w-1.5 bg-line-strong',
              )}
            />
          ))}
        </div>
        <span className="flex-1" />
        {at > 0 && (
          <Button
            variant="ghost"
            onClick={() => {
              go(at - 1);
            }}
          >
            Back
          </Button>
        )}
        {last ? (
          <>
            <Button
              variant="ghost"
              onClick={() => {
                close();
                showSettings('keys');
              }}
            >
              All keys
            </Button>
            <Button onClick={close}>Start mixing</Button>
          </>
        ) : (
          <Button
            onClick={() => {
              go(at + 1);
            }}
          >
            Next
          </Button>
        )}
      </footer>
    </>
  );
}

/** Three things to know on the first start: the sound, the music and the keys. */
export function Welcome() {
  const open = useWelcomeStore((s) => s.open);
  const close = useWelcomeStore((s) => s.close);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent className="h-[min(560px,calc(100vh-2rem))] w-[min(620px,calc(100vw-2rem))]">
        <Steps />
      </DialogContent>
    </Dialog>
  );
}
