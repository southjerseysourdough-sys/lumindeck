import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { exportMapping, importMapping, replaceMapping } from '@/lib/midi/files';
import { LEVEL_IDS, LEVELS } from '@/lib/midi/levels';
import {
  perDeckCommand,
  controlName,
  sameTarget,
  type Mapping,
  type Target,
} from '@/lib/midi/mapping';
import { presetFor } from '@/lib/midi/presets';
import { COMMAND_IDS, COMMANDS } from '@/lib/performance/keymap';
import { cn } from '@/lib/utils';
import { changeBinding, clearTarget, deviceMapping, useMidiStore } from '@/stores/midi';
import { useSettingsStore } from '@/stores/settings';
import { SettingsFooter, SettingsHeader } from './settings-page';

/** What to do with the control that is to be found. */
function askFor(target: Target): string {
  if (target.type === 'level') return 'Move it';
  if (target.type === 'command') return 'Press it';
  return target.id === 'turn' ? 'One turn right' : 'Touch it';
}

interface Row {
  group: string;
  name: string;
  /** One for each deck, or only one. */
  targets: Target[];
}

const DECKS = [0, 1];
const each = (perDeck: boolean, target: (deck?: number) => Target) =>
  perDeck ? DECKS.map(target) : [target()];

const ROWS: Row[] = [
  {
    group: 'Deck',
    name: 'Jog wheel',
    targets: each(true, (deck) => ({ type: 'jog', id: 'turn', deck })),
  },
  {
    group: 'Deck',
    name: 'Hand on the jog wheel',
    targets: each(true, (deck) => ({ type: 'jog', id: 'touch', deck })),
  },
  ...LEVEL_IDS.map((id) => ({
    group: LEVELS[id].group,
    name: LEVELS[id].name,
    targets: each(LEVELS[id].perDeck, (deck) => ({ type: 'level', id, deck })),
  })),
  ...COMMAND_IDS.map((id) => ({
    group: COMMANDS[id].group,
    name: COMMANDS[id].name,
    targets: each(perDeckCommand(id), (deck) => ({ type: 'command', id, deck })),
  })),
];
const GROUPS = [...new Set(ROWS.map((row) => row.group))].map((name) => ({
  name,
  rows: ROWS.filter((row) => row.group === name),
}));

function Cell({
  row,
  target,
  mapping,
  device,
}: {
  row: Row;
  target: Target;
  mapping: Mapping;
  device: string;
}) {
  const learning = useMidiStore((s) => s.learning);
  const learn = useMidiStore((s) => s.learn);
  const active = learning !== null && sameTarget(learning.target, target);
  const [control, binding] =
    Object.entries(mapping).find(([, bound]) => sameTarget(bound, target)) ?? [];
  const deck = target.deck === undefined ? '' : `, deck ${target.deck === 0 ? 'A' : 'B'}`;
  return (
    <button
      type="button"
      aria-label={`${row.name}${deck}: ${control ? controlName(control) : 'nothing'}`}
      aria-pressed={active}
      className={cn(
        // One for both decks is as wide as two.
        target.deck === undefined ? 'w-49' : 'w-24',
        'rounded border px-1.5 py-0.5 text-center text-xs font-semibold',
        active
          ? 'border-lumen text-lumen'
          : control
            ? 'border-line-strong bg-surface-2 text-fg hover:border-fg-subtle'
            : 'border-line text-fg-subtle hover:border-line-strong hover:text-fg-muted',
      )}
      onClick={() => {
        learn(device, active ? null : target);
      }}
    >
      {active
        ? askFor(target)
        : control
          ? `${binding?.inverted ? '↕ ' : ''}${controlName(control)}`
          : '–'}
    </button>
  );
}

/** What can be done with the control that is being changed. */
function Change({ device, mapping }: { device: string; mapping: Mapping }) {
  const learning = useMidiStore((s) => s.learning);
  const learn = useMidiStore((s) => s.learn);
  const found =
    learning && Object.entries(mapping).find(([, bound]) => sameTarget(bound, learning.target));
  if (!learning || !found) return null;
  const [control, binding] = found;
  return (
    <>
      {binding.type === 'level' && (
        <Button
          variant="ghost"
          onClick={() => {
            changeBinding(device, control, { inverted: !binding.inverted });
            learn(device, null);
          }}
        >
          Turn around
        </Button>
      )}
      <Button
        variant="ghost"
        onClick={() => {
          clearTarget(device, binding);
          learn(device, null);
        }}
      >
        Remove
      </Button>
    </>
  );
}

/** What the controls of a MIDI controller do, and the place to change it. */
export function MidiSettings() {
  const close = useSettingsStore((s) => s.close);
  const devices = useMidiStore((s) => s.devices);
  const learning = useMidiStore((s) => s.learning);
  const learn = useMidiStore((s) => s.learn);
  const [chosen, setChosen] = useState<string | null>(null);
  const device = devices.find(({ name }) => name === chosen) ?? devices[0];
  const mapping = useMidiStore((s) => deviceMapping(s, device?.name ?? ''));

  const empty = Object.keys(mapping).length === 0;
  const preset = device && presetFor(device.name);

  // Before the dialog, which would close.
  useEffect(() => {
    if (!learning) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      learn('', null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [learning, learn]);

  // The controller goes back to work when the dialog closes.
  useEffect(
    () => () => {
      learn('', null);
    },
    [learn],
  );

  return (
    <>
      <SettingsHeader title="MIDI controller">
        <p className="text-sm text-fg-muted">
          {device
            ? 'Click a field, then move the knob or press the button it should have. A knob or fader takes over once it reaches the value on the screen, so nothing jumps.'
            : 'No controller found. Connect one and it shows up here by itself.'}
        </p>
        {devices.length > 1 && (
          <select
            aria-label="Controller"
            value={device?.name}
            onChange={(event) => {
              learn('', null);
              setChosen(event.target.value);
            }}
            className="h-8 self-start rounded-md border border-line bg-surface-2 px-2 text-sm text-fg"
          >
            {devices.map(({ name }) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        )}
        {device && devices.length === 1 && <p className="text-sm text-fg">{device.name}</p>}
        {device?.error != null && <p className="text-sm text-warn">{device.error}.</p>}
      </SettingsHeader>
      {device && preset && empty && !learning && (
        <div className="flex items-center gap-4 border-b border-line p-4 text-sm text-fg-muted">
          <p className="flex-1">
            <span className="font-semibold text-fg">{preset.name}.</span> {preset.detail}
          </p>
          <Button
            variant="secondary"
            onClick={() => {
              replaceMapping(device.name, preset.mapping);
            }}
          >
            Start with this
          </Button>
        </div>
      )}
      {device && (
        <div className="min-h-0 overflow-auto p-4">
          <div className="columns-2 gap-8">
            {GROUPS.map((group) => (
              <section key={group.name} className="mb-4 break-inside-avoid">
                <h4 className="mb-1 flex gap-1 px-1.5 text-xs font-semibold text-fg-subtle">
                  <span className="flex-1">{group.name}</span>
                  {group.rows.some((row) => row.targets.length > 1) &&
                    ['A', 'B'].map((letter) => (
                      <span key={letter} className="w-24 text-center">
                        Deck {letter}
                      </span>
                    ))}
                </h4>
                <ul>
                  {group.rows.map((row) => (
                    <li
                      key={row.name}
                      className="flex min-h-7 items-center gap-1 px-1.5 text-sm text-fg-muted"
                    >
                      <span className="flex-1">{row.name}</span>
                      {row.targets.map((target) => (
                        <Cell
                          key={target.deck ?? 'all'}
                          row={row}
                          target={target}
                          mapping={mapping}
                          device={device.name}
                        />
                      ))}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
      )}
      <SettingsFooter>
        {device && !learning && (
          <>
            <Button
              variant="ghost"
              onClick={() => {
                void importMapping(device.name);
              }}
            >
              Load from a file
            </Button>
            <Button
              variant="ghost"
              disabled={empty}
              onClick={() => {
                void exportMapping(device.name);
              }}
            >
              Save to a file
            </Button>
          </>
        )}
        {device && <Change device={device.name} mapping={mapping} />}
        <span className="flex-1" />
        <Button onClick={close}>Done</Button>
      </SettingsFooter>
    </>
  );
}
