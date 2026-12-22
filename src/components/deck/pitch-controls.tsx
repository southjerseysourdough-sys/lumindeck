import { useState, type KeyboardEvent } from 'react';
import { Slider, ToggleGroup } from 'radix-ui';
import { useEngineControl } from '@/hooks/use-engine-control';
import { engine } from '@/lib/engine/client';
import {
  clampPercent,
  formatPercent,
  PITCH_RANGES,
  PITCH_STEP,
  readRatio,
  toPercent,
  toRatio,
  type PlatterSpeed,
} from '@/lib/performance/pitch';
import { useEngineStore } from '@/stores/engine';

/** Fader scale marks, as a share of the range from full slow (top) to full fast (bottom). */
const MARKS = Array.from({ length: 17 }, (_, i) => i / 8 - 1);

interface PitchControlsProps {
  deck: number;
  letter: string;
}

function LivePitchControls({ deck, letter, initial }: PitchControlsProps & { initial: number }) {
  const [ratio, setRatio] = useEngineControl(
    initial,
    (next: number) => engine.setPitch(deck, next),
    'Could not change the pitch',
  );
  const [{ speed, range }, setSwitches] = useState(() => readRatio(initial));
  const percent = toPercent(speed, ratio);
  const step = PITCH_STEP[range];
  const steps = Math.round(range / step);

  const setPercent = (next: number) => {
    setRatio(toRatio(speed, clampPercent(next, range)));
  };

  const changeSpeed = (next: PlatterSpeed) => {
    setSwitches({ speed: next, range });
    setRatio(toRatio(next, percent));
  };

  const nextRange = () => {
    const next = PITCH_RANGES[(PITCH_RANGES.indexOf(range) + 1) % PITCH_RANGES.length] ?? 8;
    setSwitches({ speed, range: next });
    setRatio(toRatio(speed, clampPercent(percent, next)));
  };

  // Home would run to full slow; on a pitch fader the useful home is zero.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Home') return;
    event.preventDefault();
    setPercent(0);
  };

  return (
    <>
      <ToggleGroup.Root
        type="single"
        value={String(speed)}
        onValueChange={(value) => {
          if (value === '33') changeSpeed(33);
          else if (value === '45') changeSpeed(45);
        }}
        aria-label={`Deck ${letter} platter speed`}
        className="gear-speed"
      >
        <ToggleGroup.Item value="33" aria-label="33⅓ rpm" className="gear-speed-key">
          33
        </ToggleGroup.Item>
        <ToggleGroup.Item value="45" aria-label="45 rpm" className="gear-speed-key">
          45
        </ToggleGroup.Item>
      </ToggleGroup.Root>

      <div className="gear-pitch">
        <output className="gear-pitch-value" aria-label={`Deck ${letter} pitch percent`}>
          {formatPercent(percent)}
        </output>
        <div className="gear-pitch-slot">
          <div className="gear-pitch-marks" aria-hidden>
            {MARKS.map((mark, i) => (
              <span key={mark} data-major={i % 4 === 0 || undefined}>
                {i % 4 === 0 &&
                  `${mark < 0 ? '−' : mark > 0 ? '+' : ''}${String(Math.abs(mark * range))}`}
              </span>
            ))}
          </div>
          <Slider.Root
            orientation="vertical"
            inverted
            min={-steps}
            max={steps}
            value={[Math.round(percent / step)]}
            onValueChange={([value]) => {
              if (value !== undefined) setPercent(value * step);
            }}
            onDoubleClick={() => {
              setPercent(0);
            }}
            onKeyDownCapture={onKeyDown}
            className="gear-fader"
          >
            <Slider.Track className="gear-fader-rail" />
            <Slider.Thumb
              className="gear-fader-cap"
              aria-label={`Deck ${letter} pitch`}
              aria-valuetext={`${formatPercent(percent)} percent`}
            />
          </Slider.Root>
          <span className="gear-zero-led" data-lit={percent === 0 || undefined} aria-hidden />
        </div>
        <button
          type="button"
          onClick={nextRange}
          aria-label={`Deck ${letter} pitch range, plus or minus ${String(range)} percent`}
          title="Change the pitch range"
          className="gear-range"
        >
          ±{range}
        </button>
      </div>
    </>
  );
}

/** Speed switch and pitch fader. They appear once the engine has reported its current pitch. */
export function PitchControls({ deck, letter }: PitchControlsProps) {
  const ready = useEngineStore((s) => s.decks[deck] !== undefined);
  const initial = useEngineStore.getState().decks[deck]?.pitch;
  return ready && initial !== undefined ? (
    <LivePitchControls deck={deck} letter={letter} initial={initial} />
  ) : null;
}
