import { Slider, ToggleGroup } from 'radix-ui';
import { Knob } from '@/components/ui/knob';
import { useMixerControl } from '@/hooks/use-engine-control';
import type { CrossfadeCurve, MixerSnapshot } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';
import { useKeyLabels } from '@/stores/keys';
import { useCrossfaderPosition, usePerformanceStore } from '@/stores/performance';
import { setMaster, useMaster } from '@/stores/tone';
import { GearStrip } from './gear-strip';
import { LedMeter } from './led-meter';
import { LimitLamp } from './limit-lamp';
import { PhonesPanel } from './phones-panel';

const CROSS_MARKS = Array.from({ length: 11 }, (_, i) => i);

function MixerControls({ initial }: { initial: MixerSnapshot }) {
  const a = initial.channels[0];
  const b = initial.channels[1];
  const position = useCrossfaderPosition() ?? initial.crossfader;
  const moveRest = usePerformanceStore((s) => s.moveRest);
  const faderMode = usePerformanceStore((s) => s.faderMode);
  const toggleFaderMode = usePerformanceStore((s) => s.toggleFaderMode);
  const cutHeld = usePerformanceStore((s) => s.heldCuts.length > 0);
  const [curve, setCurve] = useMixerControl(initial.curve, (next: CrossfadeCurve) => ({
    type: 'curve',
    curve: next,
  }));
  const master = useMaster();
  const keys = useKeyLabels();
  if (!a || !b) return null;

  const travel = Math.round(position * 100);
  const faderReadout =
    travel === 0 ? 'Center' : `${travel < 0 ? 'A' : 'B'} ${String(Math.abs(travel))}%`;

  return (
    <section className="gear-mixer" aria-labelledby="mixer-title">
      <h2 id="mixer-title" className="sr-only">
        Mixer
      </h2>
      <div className="gear-mixer-strips">
        <GearStrip deck={0} initial={a} />
        <section className="gear-strip gear-master" aria-label="Master">
          <h3 className="gear-legend">Master</h3>
          <Knob
            label="Master level"
            legend="Level"
            size="large"
            min={-60}
            max={0}
            resetValue={0}
            value={master}
            onValueChange={(db) => {
              setMaster(0, db);
            }}
          />
          <LimitLamp />
          <div className="gear-meters">
            <LedMeter deck={0} label="Channel A peak" scale />
            <LedMeter label="Master output peak" scale />
            <LedMeter deck={1} label="Channel B peak" />
          </div>
          <div className="gear-legend gear-meter-names" aria-hidden>
            <span data-deck-color="A">A</span>
            <span>M</span>
            <span data-deck-color="B">B</span>
          </div>
        </section>
        <GearStrip deck={1} initial={b} />
      </div>
      <PhonesPanel />
      <div className="gear-cross-panel">
        <div className="gear-cross-switches">
          <ToggleGroup.Root
            type="single"
            value={curve}
            onValueChange={(value) => {
              if (value === 'blend' || value === 'cut') setCurve(value);
            }}
            aria-label="Crossfader curve"
            className="gear-assign"
          >
            <ToggleGroup.Item value="blend" className="gear-assign-key">
              Blend
            </ToggleGroup.Item>
            <ToggleGroup.Item value="cut" className="gear-assign-key">
              Cut
            </ToggleGroup.Item>
          </ToggleGroup.Root>
          <span className="gear-cut-hint" data-lit={cutHeld || undefined}>
            {keys('cut')
              .names.slice(0, 2)
              .map((name) => (
                <kbd key={name}>{name} </kbd>
              ))}
            {faderMode === 'open' ? 'cut' : 'open'}
          </span>
          <ToggleGroup.Root
            type="single"
            value={faderMode}
            onValueChange={(value) => {
              if ((value === 'open' || value === 'closed') && value !== faderMode)
                toggleFaderMode();
            }}
            aria-label={`Fader mode${keys('faderMode').hint}`}
            className="gear-assign"
          >
            <ToggleGroup.Item value="open" className="gear-assign-key">
              Rest open
            </ToggleGroup.Item>
            <ToggleGroup.Item value="closed" className="gear-assign-key">
              Rest closed
            </ToggleGroup.Item>
          </ToggleGroup.Root>
        </div>
        <div className="gear-cross-row">
          <span className="gear-legend" data-deck-color="A">
            A
          </span>
          <div className="gear-cross-slot">
            <div className="gear-cross-marks" aria-hidden>
              {CROSS_MARKS.map((mark) => (
                <span key={mark} data-major={mark % 5 === 0 || undefined} />
              ))}
            </div>
            <Slider.Root
              min={-100}
              max={100}
              value={[travel]}
              onValueChange={([value]) => {
                if (value !== undefined) moveRest(value / 100);
              }}
              className="gear-cross"
            >
              <Slider.Track className="gear-cross-rail" />
              <Slider.Thumb
                className="gear-cross-cap"
                aria-label="Crossfader"
                aria-valuetext={faderReadout}
              />
            </Slider.Root>
          </div>
          <span className="gear-legend" data-deck-color="B">
            B
          </span>
        </div>
      </div>
    </section>
  );
}

export function MixerPanel() {
  const available = useEngineStore((state) => state.mixer !== null);
  const snapshot = useEngineStore.getState().mixer;
  return available && snapshot ? <MixerControls initial={snapshot} /> : null;
}
