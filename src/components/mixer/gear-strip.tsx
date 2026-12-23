import { useKeyLabels } from '@/stores/keys';
import { Slider, ToggleGroup } from 'radix-ui';
import { Knob } from '@/components/ui/knob';
import { useMixerControl } from '@/hooks/use-engine-control';
import type { EqBand, MixerChannel, MixerSide } from '@/lib/engine/types';
import { formatFilter } from '@/lib/performance/filter';
import { CueButton } from './phones-panel';
import {
  setFader,
  setFilter,
  setTrim,
  toggleKill,
  useFader,
  useFilter,
  useKill,
  useTrim,
} from '@/stores/tone';

const SIDES = [
  ['a', 'A'],
  ['thru', 'Thru'],
  ['b', 'B'],
] as const;

const FADER_MARKS = Array.from({ length: 11 }, (_, i) => 10 - i);

const EQ_MIN_DB = -26;
const EQ_MAX_DB = 6;

/** The bottom stop of an EQ knob is fully off, like an isolator. */
const formatEq = (db: number) =>
  db <= EQ_MIN_DB ? 'Off' : `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`;

const KILL_COMMANDS = { low: 'killLow', mid: 'killMid', high: 'killHigh' } as const;

interface EqRowProps {
  deck: number;
  letter: string;
  band: EqBand;
  legend: string;
  initial: number;
}

function EqRow({ deck, letter, band, legend, initial }: EqRowProps) {
  const { names, hint, aria } = useKeyLabels()(KILL_COMMANDS[band]);
  const [db, setDb] = useMixerControl(initial, (value) => ({ type: 'eq', deck, band, db: value }));
  const killed = useKill(deck, band);
  return (
    <>
      <Knob
        label={`Channel ${letter} ${band} EQ`}
        legend={legend}
        min={EQ_MIN_DB}
        max={EQ_MAX_DB}
        resetValue={0}
        format={formatEq}
        value={db}
        onValueChange={setDb}
      />
      <button
        type="button"
        className="gear-kill"
        aria-label={`Kill channel ${letter} ${band}`}
        aria-pressed={killed}
        aria-keyshortcuts={aria}
        title={`Kill ${band}${hint}`}
        onClick={() => {
          toggleKill(deck, band);
        }}
      >
        {/* Longer names do not fit; the tooltip has them. */}
        {names.find((name) => name.length <= 2) ?? '×'}
      </button>
    </>
  );
}

/** A mixer channel: trim, isolator EQ with kills, filter, long fader and crossfader switch. */
export function GearStrip({ deck, initial }: { deck: number; initial: MixerChannel }) {
  const letter = deck === 0 ? 'A' : 'B';
  const [side, setSide] = useMixerControl(initial.side, (value: MixerSide) => ({
    type: 'assignment',
    deck,
    side: value,
  }));
  const trim = useTrim(deck);
  const filter = useFilter(deck);
  const level = useFader(deck);
  const eq = { deck, letter };
  const keys = useKeyLabels();

  return (
    <section className="gear-strip" data-deck-color={letter} aria-label={`Channel ${letter}`}>
      <h3 className="gear-legend gear-strip-name">Channel {letter}</h3>
      <div className="gear-strip-body">
        <div className="gear-tone">
          <Knob
            label={`Channel ${letter} trim`}
            legend="Trim"
            min={-12}
            max={12}
            resetValue={0}
            value={trim}
            onValueChange={(db) => {
              setTrim(deck, db);
            }}
          />
          <CueButton deck={deck} letter={letter} />
          <EqRow {...eq} band="high" legend="Hi" initial={initial.eqDb.high} />
          <EqRow {...eq} band="mid" legend="Mid" initial={initial.eqDb.mid} />
          <EqRow {...eq} band="low" legend="Low" initial={initial.eqDb.low} />
          <Knob
            label={`Channel ${letter} filter`}
            legend="Filter"
            min={-1}
            max={1}
            resetValue={0}
            step={0.05}
            fineStep={0.01}
            format={formatFilter}
            showValue={filter !== 0}
            value={filter}
            onValueChange={(position) => {
              setFilter(deck, position);
            }}
          />
          <span className="gear-key-hint" aria-hidden>
            {keys('filterLow').names[0]} {keys('filterHigh').names[0]}
          </span>
        </div>
        <div className="gear-strip-throw">
          <div className="gear-fader-marks" aria-hidden>
            {FADER_MARKS.map((mark) => (
              <span key={mark} data-major={mark % 5 === 0 || undefined}>
                {mark % 5 === 0 && <b>{mark}</b>}
              </span>
            ))}
          </div>
          <Slider.Root
            orientation="vertical"
            max={100}
            value={[Math.round(level * 100)]}
            onValueChange={([value]) => {
              if (value !== undefined) setFader(deck, value / 100);
            }}
            className="gear-fader"
            title="Up and down arrow keys"
          >
            <Slider.Track className="gear-fader-rail" />
            <Slider.Thumb
              className="gear-fader-cap"
              aria-label={`Channel ${letter} fader`}
              aria-valuetext={`${(level * 100).toFixed(0)} percent`}
            />
          </Slider.Root>
        </div>
      </div>
      <ToggleGroup.Root
        type="single"
        value={side}
        onValueChange={(value) => {
          if (value === 'a' || value === 'thru' || value === 'b') setSide(value);
        }}
        aria-label={`Channel ${letter} crossfader routing`}
        className="gear-assign"
      >
        {SIDES.map(([value, name]) => (
          <ToggleGroup.Item key={value} value={value} className="gear-assign-key">
            {name}
          </ToggleGroup.Item>
        ))}
      </ToggleGroup.Root>
    </section>
  );
}
