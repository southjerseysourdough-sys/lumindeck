import { Knob } from '@/components/ui/knob';
import { useMixerControl } from '@/hooks/use-engine-control';
import type { FxKind, FxSnapshot } from '@/lib/engine/types';
import { formatBeats } from '@/lib/performance/beats';
import { useEngineStore } from '@/stores/engine';
import { changeFx, toggleFx } from '@/stores/fx';
import { useKeyLabels } from '@/stores/keys';

const KINDS: { kind: FxKind; name: string; title: string; longest: number }[] = [
  { kind: 'echo', name: 'Echo', title: 'Repeats after each length', longest: 4 },
  { kind: 'reverb', name: 'Reverb', title: 'A room that dies away over the length', longest: 16 },
  { kind: 'flanger', name: 'Flanger', title: 'One sweep in the length', longest: 16 },
  { kind: 'phaser', name: 'Phaser', title: 'One sweep in the length', longest: 16 },
  { kind: 'filter', name: 'Filter', title: 'Closes and opens once in the length', longest: 16 },
  { kind: 'crush', name: 'Crush', title: 'Rough at the start of each length', longest: 16 },
  { kind: 'gate', name: 'Gate', title: 'Sound for half of each length', longest: 4 },
];
const LENGTHS = [1 / 8, 1 / 4, 1 / 2, 3 / 4, 1, 2, 4, 8, 16];

const formatLength = (beats: number) => (beats === 3 / 4 ? '3/4' : formatBeats(beats));
const formatAmount = (amount: number) => `${String(Math.round(amount * 100))}%`;

const COMMANDS = ['fx1', 'fx2'] as const;

/** One effect unit. Except for the knob it shows what the engine is doing. */
function FxUnit({ unit, initial, decks }: { unit: number; initial: FxSnapshot; decks: number }) {
  const name = `FX ${String(unit + 1)}`;
  const keys = useKeyLabels();
  const command = COMMANDS[unit];
  const shortcut = command && keys(command);
  const kind = useEngineStore((s) => s.mixer?.fx[unit]?.kind ?? initial.kind);
  const on = useEngineStore((s) => s.mixer?.fx[unit]?.on ?? false);
  const beats = useEngineStore((s) => s.mixer?.fx[unit]?.beats ?? initial.beats);
  // Text, as a new list every time would draw this 60 times a second.
  const assigned = useEngineStore((s) => s.mixer?.fx[unit]?.decks.map(Number).join('') ?? '');
  const [amount, setAmount] = useMixerControl(initial.amount, (value) => ({
    type: 'fxAmount',
    unit,
    amount: value,
  }));
  const chosen = KINDS.find((k) => k.kind === kind);
  const lengths = LENGTHS.filter((l) => l <= (chosen?.longest ?? 4));
  const shorter = lengths.findLast((l) => l < beats);
  const longer = lengths.find((l) => l > beats);

  return (
    <section className="gear-fx-unit" aria-label={name}>
      <button
        type="button"
        aria-pressed={on}
        aria-keyshortcuts={shortcut?.aria}
        title={`Turn ${name} ${on ? 'off' : 'on'}${shortcut?.hint ?? ''}`}
        onClick={() => {
          toggleFx(unit);
        }}
      >
        {name}
      </button>
      <select
        aria-label={`${name} effect`}
        title={chosen?.title}
        value={kind}
        onChange={(event) => {
          const next = KINDS.find((k) => k.kind === event.target.value);
          if (next) changeFx({ type: 'fxKind', unit, kind: next.kind });
          // The keyboard belongs to the decks again.
          event.target.blur();
        }}
      >
        {KINDS.map((k) => (
          <option key={k.kind} value={k.kind}>
            {k.name}
          </option>
        ))}
      </select>
      <div className="gear-fx-group" role="group" aria-label={`${name} length`}>
        <button
          type="button"
          aria-label={`${name} shorter`}
          title="Shorter"
          disabled={shorter === undefined}
          onClick={() => {
            if (shorter !== undefined) changeFx({ type: 'fxBeats', unit, beats: shorter });
          }}
        >
          −
        </button>
        <output aria-label={`${name} length in beats`} title="Length in beats">
          {formatLength(beats)}
        </output>
        <button
          type="button"
          aria-label={`${name} longer`}
          title="Longer"
          disabled={longer === undefined}
          onClick={() => {
            if (longer !== undefined) changeFx({ type: 'fxBeats', unit, beats: longer });
          }}
        >
          +
        </button>
      </div>
      <Knob
        label={`${name} amount`}
        legend="Amount"
        min={0}
        max={1}
        resetValue={0.5}
        step={0.05}
        fineStep={0.01}
        format={formatAmount}
        value={amount}
        onValueChange={setAmount}
      />
      <div className="gear-fx-group gear-fx-decks" role="group" aria-label={`${name} decks`}>
        {['A', 'B'].slice(0, decks).map((letter, deck) => {
          const here = assigned[deck] === '1';
          return (
            <button
              key={letter}
              type="button"
              data-deck-color={letter}
              aria-label={`${name} on deck ${letter}`}
              aria-pressed={here}
              title={`${here ? 'Take' : 'Put'} ${name} ${here ? 'off' : 'on'} deck ${letter}`}
              onClick={() => {
                changeFx({ type: 'fxDeck', unit, deck, on: !here });
              }}
            >
              {letter}
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** The effect units. They come after the faders, so an echo rings on when a channel is cut. */
export function FxBar({ deckCount }: { deckCount: number }) {
  const ready = useEngineStore((s) => s.mixer !== null);
  const units = ready ? (useEngineStore.getState().mixer?.fx ?? []) : [];
  if (units.length === 0) return null;
  return (
    <section className="gear-mixer gear-fx" aria-label="Effects">
      {units.map((initial, unit) => (
        <FxUnit key={unit} unit={unit} initial={initial} decks={deckCount} />
      ))}
    </section>
  );
}
