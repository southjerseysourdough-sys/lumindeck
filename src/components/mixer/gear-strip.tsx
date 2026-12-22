import { Slider, ToggleGroup } from 'radix-ui';
import { Knob } from '@/components/ui/knob';
import type { MixerSide } from '@/lib/engine/types';
import { LedMeter } from './led-meter';

const SIDES = [
  ['a', 'A'],
  ['thru', 'Thru'],
  ['b', 'B'],
] as const;

const FADER_MARKS = Array.from({ length: 11 }, (_, i) => 10 - i);

interface GearStripProps {
  deck: number;
  letter: string;
  trim: number;
  onTrim: (db: number) => void;
  level: number;
  onLevel: (level: number) => void;
  side: MixerSide;
  onSide: (side: MixerSide) => void;
}

/** A mixer channel drawn as hardware: gain, LED ladder, long fader and crossfader switch. */
export function GearStrip(props: GearStripProps) {
  const { deck, letter, trim, onTrim, level, onLevel, side, onSide } = props;
  return (
    <section className="gear-strip" data-deck-color={letter} aria-label={`Channel ${letter}`}>
      <h3 className="gear-legend gear-strip-name">Channel {letter}</h3>
      <Knob
        variant="metal"
        label={`${letter} Trim`}
        min={-12}
        max={12}
        resetValue={0}
        value={trim}
        onValueChange={onTrim}
      />
      <div className="gear-strip-throw">
        <div className="gear-fader-marks" aria-hidden>
          {FADER_MARKS.map((mark) => (
            <span key={mark} data-major={mark % 5 === 0 || undefined}>
              {mark % 5 === 0 && mark}
            </span>
          ))}
        </div>
        <Slider.Root
          orientation="vertical"
          max={100}
          value={[Math.round(level * 100)]}
          onValueChange={([value]) => {
            if (value !== undefined) onLevel(value / 100);
          }}
          className="gear-fader"
        >
          <Slider.Track className="gear-fader-rail" />
          <Slider.Thumb
            className="gear-fader-cap"
            aria-label={`Channel ${letter} fader`}
            aria-valuetext={`${(level * 100).toFixed(0)} percent`}
          />
        </Slider.Root>
        <LedMeter deck={deck} label={`Channel ${letter} peak`} />
      </div>
      <ToggleGroup.Root
        type="single"
        value={side}
        onValueChange={(value) => {
          if (value === 'a' || value === 'thru' || value === 'b') onSide(value);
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
