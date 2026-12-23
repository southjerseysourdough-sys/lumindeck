import type { KeyboardEvent } from 'react';
import { Slider, ToggleGroup } from 'radix-ui';
import { formatPercent, PITCH_STEP } from '@/lib/performance/pitch';
import { bendRatio, usePerformanceStore } from '@/stores/performance';
import { useEngineStore } from '@/stores/engine';
import { useKeyLabels } from '@/stores/keys';
import { nextPitchRange, setPitchPercent, setPlatterSpeed, useDeckPitch } from '@/stores/pitch';

/** Fader scale marks, as a share of the range from full slow (top) to full fast (bottom). */
const MARKS = Array.from({ length: 17 }, (_, i) => i / 8 - 1);

interface PitchControlsProps {
  deck: number;
  letter: string;
}

/** Speed switch and pitch fader. They appear once the engine has reported its current pitch. */
export function PitchControls({ deck, letter }: PitchControlsProps) {
  const ready = useEngineStore((s) => s.decks[deck] !== undefined);
  const { speed, range, percent } = useDeckPitch(deck);
  // Only which way: a hand on the platter changes the amount many times a second.
  const bend = usePerformanceStore((s) => Math.sign(bendRatio(s, deck) - 1));
  const keys = useKeyLabels();
  if (!ready) return null;
  const step = PITCH_STEP[range];
  const steps = Math.round(range / step);

  // Home would run to full slow; on a pitch fader the useful home is zero.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Home') return;
    event.preventDefault();
    setPitchPercent(deck, 0);
  };

  return (
    <>
      <ToggleGroup.Root
        type="single"
        value={String(speed)}
        onValueChange={(value) => {
          if (value === '33') setPlatterSpeed(deck, 33);
          else if (value === '45') setPlatterSpeed(deck, 45);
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
        <output
          aria-live="off"
          className="gear-pitch-value"
          title={`Bend while held: slower${keys('bendDown').hint}, faster${keys('bendUp').hint}. Step the pitch: down${keys('pitchDown').hint}, up${keys('pitchUp').hint}.`}
          aria-label={`Deck ${letter} pitch percent`}
        >
          {formatPercent(percent)}
        </output>
        <span className="gear-key-hint" aria-hidden>
          <b data-lit={bend < 0 || undefined}>{keys('bendDown').names[0]}</b> bend{' '}
          <b data-lit={bend > 0 || undefined}>{keys('bendUp').names[0]}</b>
        </span>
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
              if (value !== undefined) setPitchPercent(deck, value * step);
            }}
            onDoubleClick={() => {
              setPitchPercent(deck, 0);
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
          onClick={() => {
            nextPitchRange(deck);
          }}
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
