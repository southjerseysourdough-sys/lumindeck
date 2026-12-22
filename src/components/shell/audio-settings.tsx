import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { engine, errorMessage } from '@/lib/engine/client';
import { bufferChoices, fitToDevice, sameConfig, selectedDevice } from '@/lib/engine/output';
import type { OutputConfig, OutputDevice, OutputMode } from '@/lib/engine/types';
import { formatRate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useEngineStore } from '@/stores/engine';
import { applyOutput } from '@/stores/output';

function Choice({
  group,
  checked,
  disabled = false,
  onSelect,
  title,
  detail,
}: {
  group: string;
  checked: boolean;
  disabled?: boolean;
  onSelect: () => void;
  title: string;
  detail?: ReactNode;
}) {
  return (
    <label
      className={cn(
        'flex min-h-9 items-center gap-3 rounded-md border px-3 py-2 transition-colors duration-120',
        'has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-lumen',
        checked ? 'border-lumen/60 bg-surface-3' : 'border-line bg-surface-2',
        disabled ? 'opacity-50' : 'hover:bg-surface-3',
      )}
    >
      <input
        type="radio"
        name={group}
        checked={checked}
        disabled={disabled}
        onChange={onSelect}
        className="size-4 shrink-0 accent-lumen outline-none"
      />
      <span className="min-w-0">
        <span className="block truncate text-fg">{title}</span>
        {detail && <span className="block text-xs text-fg-muted">{detail}</span>}
      </span>
    </label>
  );
}

function Group({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-xs font-semibold tracking-wider text-fg-muted uppercase">
        {legend}
      </legend>
      {children}
    </fieldset>
  );
}

/** What is running right now, measured by the engine. */
function CurrentOutput() {
  const info = useEngineStore((s) => s.appInfo?.output.info ?? null);
  const stats = useEngineStore((s) => s.stats);
  if (!info) return <p className="text-sm text-danger">Audio is not running.</p>;
  return (
    <p className="text-sm text-fg-muted">
      Now: <span className="text-fg">{info.device}</span>, {info.mode},{' '}
      {formatRate(info.sampleRate)}
      {stats && stats.outputLatencyMs > 0 && (
        <>
          , measured delay{' '}
          <span className="font-semibold text-fg tabular-nums">
            {stats.outputLatencyMs.toFixed(1)} ms
          </span>
        </>
      )}
    </p>
  );
}

function SettingsForm({ current, onClose }: { current: OutputConfig; onClose: () => void }) {
  const running = useEngineStore((s) => s.appInfo?.output.info?.device ?? null);
  const [devices, setDevices] = useState<OutputDevice[] | null>(null);
  const [draft, setDraft] = useState(current);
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

  const known = devices ?? [];
  const device = selectedDevice(draft, known);
  const defaultName = known.find((d) => d.isDefault)?.name;
  const missing = devices !== null && draft.device !== null && !device;
  // Audio stays on its device when the Windows default moves, so following it is a change too.
  const defaultMoved =
    draft.device === null && defaultName !== undefined && defaultName !== running;
  const changed = running === null || defaultMoved || !sameConfig(draft, current);

  const change = (next: Partial<OutputConfig>) => {
    setProblem(null);
    setDraft((d) => fitToDevice({ ...d, ...next }, known));
  };

  const apply = () => {
    setApplying(true);
    setProblem(null);
    applyOutput(draft)
      .then(setProblem)
      .catch((error: unknown) => {
        setProblem(errorMessage(error));
      })
      .finally(() => {
        setApplying(false);
      });
  };

  const modes: { mode: OutputMode; title: string; detail: string }[] = [
    {
      mode: 'shared',
      title: 'Shared',
      detail: 'Other apps can play too. Windows adds about 30 ms of delay.',
    },
    {
      mode: 'exclusive',
      title: 'Exclusive',
      detail:
        device && !device.exclusive
          ? 'This device does not support it.'
          : 'Fastest response, best for scratching. Other apps are silent on this device.',
    },
  ];

  return (
    <>
      <header className="flex flex-col gap-1 border-b border-line p-4 pr-14">
        <DialogTitle>Audio output</DialogTitle>
        <DialogDescription className="sr-only">
          Choose the output device, how it is shared, and the buffer size.
        </DialogDescription>
        <CurrentOutput />
      </header>

      <div className="flex min-h-0 flex-col gap-5 overflow-auto p-4">
        <Group legend="Device">
          {devices === null && !problem && (
            <p className="text-sm text-fg-muted">Looking for devices…</p>
          )}
          {devices !== null && (
            <div className="flex flex-col gap-2">
              <Choice
                group="device"
                checked={draft.device === null}
                onSelect={() => {
                  change({ device: null });
                }}
                title="Windows default"
                detail={defaultName ?? 'No device connected'}
              />
              {devices.map((d) => (
                <Choice
                  key={d.id}
                  group="device"
                  checked={draft.device === d.id}
                  onSelect={() => {
                    change({ device: d.id });
                  }}
                  title={d.name}
                />
              ))}
              {missing && (
                <p className="text-xs text-warn">The chosen device is not connected right now.</p>
              )}
            </div>
          )}
        </Group>

        <Group legend="Mode">
          <div className="grid grid-cols-2 gap-2">
            {modes.map(({ mode, title, detail }) => (
              <Choice
                key={mode}
                group="mode"
                checked={draft.mode === mode}
                disabled={mode === 'exclusive' && device?.exclusive === null}
                onSelect={() => {
                  change({ mode });
                }}
                title={title}
                detail={detail}
              />
            ))}
          </div>
        </Group>

        {draft.mode === 'exclusive' && (
          <Group legend="Buffer">
            <div className="flex flex-wrap gap-2">
              {bufferChoices(device).map((ms) => (
                <Choice
                  key={ms}
                  group="buffer"
                  checked={draft.bufferMs === ms}
                  onSelect={() => {
                    change({ bufferMs: ms });
                  }}
                  title={`${String(ms)} ms`}
                />
              ))}
            </div>
            <p className="mt-2 text-xs text-fg-muted">
              Smaller reacts faster. If you hear crackles, pick a larger one.
            </p>
          </Group>
        )}

        {problem && (
          <p
            role="alert"
            className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-fg"
          >
            Could not switch: {problem}
          </p>
        )}
      </div>

      <footer className="flex items-center justify-end gap-2 border-t border-line p-4">
        <p className="mr-auto text-xs text-fg-muted">Applying pauses the sound for a moment.</p>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
        <Button onClick={apply} disabled={!changed || applying || devices === null}>
          {applying ? 'Applying…' : 'Apply'}
        </Button>
      </footer>
    </>
  );
}

interface AudioSettingsProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Output device, sharing mode and buffer. The form starts fresh each time it opens. */
export function AudioSettings({ open, onOpenChange }: AudioSettingsProps) {
  const config = useEngineStore((s) => s.appInfo?.output.config ?? null);
  if (!config) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <SettingsForm
          current={config}
          onClose={() => {
            onOpenChange(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
