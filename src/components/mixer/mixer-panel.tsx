import { useRef, useState } from 'react';
import { Slider, ToggleGroup } from 'radix-ui';
import { toast } from 'sonner';
import { Knob } from '@/components/ui/knob';
import { useAnimationFrame } from '@/hooks/use-animation-frame';
import { engine, errorMessage } from '@/lib/engine/client';
import type {
  CrossfadeCurve,
  MixerChannel,
  MixerControl,
  MixerSide,
  MixerSnapshot,
} from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';
import { useCrossfaderPosition, usePerformanceStore } from '@/stores/performance';

const choices = {
  a: 'A',
  thru: 'Thru',
  b: 'B',
} as const;

const toggleClass =
  'min-h-9 rounded px-2.5 text-xs font-semibold text-fg-muted hover:text-fg data-[state=on]:bg-surface-3 data-[state=on]:text-fg data-[state=on]:shadow-[inset_0_0_0_1px_var(--line-strong)]';

/** Keep the visible control responsive and coalesce motion while IPC is in flight. */
function useMixerControl<T>(initial: T, command: (value: T) => MixerControl) {
  const [value, setValue] = useState(initial);
  const sendState = useRef({
    accepted: initial,
    pending: null as { value: T } | null,
    busy: false,
  });

  function change(next: T) {
    setValue(next);
    const queue = sendState.current;
    queue.pending = { value: next };
    if (queue.busy) return;
    queue.busy = true;
    const takePending = () => {
      const pending = queue.pending;
      queue.pending = null;
      return pending;
    };
    void (async () => {
      for (let pending = takePending(); pending; pending = takePending()) {
        const latest = pending.value;
        if (Object.is(latest, queue.accepted)) continue;
        try {
          await engine.setMixer(command(latest));
          queue.accepted = latest;
        } catch (error) {
          if (!queue.pending) {
            setValue(queue.accepted);
            toast.error('Could not update the mixer', { description: errorMessage(error) });
          }
        }
      }
      queue.busy = false;
    })();
  }

  return [value, change] as const;
}

function PeakMeter({ deck, label }: { deck?: number; label: string }) {
  const meter = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLSpanElement>(null);
  const lastDb = useRef(-60);

  useAnimationFrame(() => {
    const mixer = useEngineStore.getState().mixer;
    const peak = (deck === undefined ? mixer?.masterPeak : mixer?.channels[deck]?.peak) ?? 0;
    const db = Math.max(-60, Math.min(0, 20 * Math.log10(peak)));
    if (fill.current) fill.current.style.clipPath = `inset(${((-db / 60) * 100).toFixed(2)}% 0 0)`;
    const wholeDb = Math.round(db);
    if (meter.current && wholeDb !== lastDb.current) {
      lastDb.current = wholeDb;
      meter.current.setAttribute('aria-valuenow', String(wholeDb));
      meter.current.setAttribute('aria-valuetext', `${String(wholeDb)} dBFS`);
    }
  });

  return (
    <div
      ref={meter}
      role="meter"
      aria-label={label}
      aria-valuemin={-60}
      aria-valuemax={0}
      aria-valuenow={-60}
      aria-valuetext="−60 dBFS"
      className="mixer-meter"
    >
      <span ref={fill} className="mixer-meter-fill" />
    </div>
  );
}

function MixerChannelStrip({ deck, initial }: { deck: number; initial: MixerChannel }) {
  const letter = deck === 0 ? 'A' : 'B';
  const [trim, setTrim] = useMixerControl(initial.trimDb, (db) => ({ type: 'trim', deck, db }));
  const [level, setLevel] = useMixerControl(initial.fader, (value) => ({
    type: 'fader',
    deck,
    level: value,
  }));
  const [side, setSide] = useMixerControl(initial.side, (value: MixerSide) => ({
    type: 'assignment',
    deck,
    side: value,
  }));

  return (
    <section className="mixer-strip" data-deck-color={letter} aria-label={`Channel ${letter}`}>
      <h3 className="mixer-strip-title">Channel {letter}</h3>
      <div className="mixer-strip-controls">
        <Knob
          label={`${letter} Trim`}
          min={-12}
          max={12}
          resetValue={0}
          value={trim}
          onValueChange={setTrim}
        />
        <div className="mixer-fader-slot">
          <Slider.Root
            orientation="vertical"
            max={100}
            value={[Math.round(level * 100)]}
            onValueChange={([value]) => {
              if (value !== undefined) setLevel(value / 100);
            }}
            className="mixer-channel-fader"
          >
            <Slider.Track className="mixer-channel-rail">
              <Slider.Range className="mixer-channel-range" />
            </Slider.Track>
            <Slider.Thumb
              className="mixer-fader-grip"
              aria-label={`Channel ${letter} fader`}
              aria-valuetext={`${(level * 100).toFixed(0)} percent`}
            />
          </Slider.Root>
          <PeakMeter deck={deck} label={`Channel ${letter} peak`} />
        </div>
      </div>
      <ToggleGroup.Root
        type="single"
        value={side}
        onValueChange={(value) => {
          if (value === 'a' || value === 'thru' || value === 'b') setSide(value);
        }}
        aria-label={`Channel ${letter} crossfader routing`}
        className="mixer-switch"
      >
        {Object.entries(choices).map(([value, name]) => (
          <ToggleGroup.Item key={value} value={value} className={toggleClass}>
            {name}
          </ToggleGroup.Item>
        ))}
      </ToggleGroup.Root>
    </section>
  );
}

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
  const [master, setMaster] = useMixerControl(initial.masterDb, (db) => ({ type: 'master', db }));
  if (!a || !b) return null;

  const travel = Math.round(position * 100);
  const faderReadout =
    travel === 0 ? 'Center' : `${travel < 0 ? 'A' : 'B'} ${String(Math.abs(travel))}%`;

  return (
    <section className="mixer-panel" aria-labelledby="mixer-title">
      <h2 id="mixer-title" className="mixer-title">
        Mixer
      </h2>
      <div className="mixer-strips">
        <MixerChannelStrip deck={0} initial={a} />
        <section className="mixer-strip mixer-master" aria-label="Master">
          <h3 className="mixer-strip-title">Master</h3>
          <div className="mixer-strip-controls">
            <Knob
              label="Master Level"
              min={-60}
              max={0}
              resetValue={0}
              value={master}
              onValueChange={setMaster}
            />
            <PeakMeter label="Master output peak" />
          </div>
        </section>
        <MixerChannelStrip deck={1} initial={b} />
      </div>
      <div className="mixer-crossfade">
        <div className="mixer-crossfade-heading">
          <div className="flex items-center gap-2.5">
            <h3 className="text-xs font-semibold text-fg">Crossfader</h3>
            <span aria-hidden className="min-w-14 font-mono text-xs text-fg-muted">
              {faderReadout}
            </span>
          </div>
          <ToggleGroup.Root
            type="single"
            value={curve}
            onValueChange={(value) => {
              if (value === 'blend' || value === 'cut') setCurve(value);
            }}
            aria-label="Crossfader curve"
            className="mixer-switch"
          >
            <ToggleGroup.Item value="blend" className={toggleClass}>
              Blend
            </ToggleGroup.Item>
            <ToggleGroup.Item value="cut" className={toggleClass}>
              Cut
            </ToggleGroup.Item>
          </ToggleGroup.Root>
        </div>
        <div className="mixer-crossfade-heading">
          <ToggleGroup.Root
            type="single"
            value={faderMode}
            onValueChange={(value) => {
              if ((value === 'open' || value === 'closed') && value !== faderMode)
                toggleFaderMode();
            }}
            aria-label="Fader mode (G)"
            className="mixer-switch"
          >
            <ToggleGroup.Item value="open" className={toggleClass}>
              Rest open
            </ToggleGroup.Item>
            <ToggleGroup.Item value="closed" className={toggleClass}>
              Rest closed
            </ToggleGroup.Item>
          </ToggleGroup.Root>
          <span
            className={`rounded px-2 py-1 font-mono text-2xs font-semibold tracking-wider uppercase transition-colors duration-75 ${
              cutHeld ? 'bg-lumen text-bg' : 'text-fg-subtle'
            }`}
            aria-live="off"
          >
            {faderMode === 'open' ? 'D F cut' : 'D F open'}
          </span>
        </div>
        <div className="mixer-crossfade-row">
          <span className="mixer-endpoint" data-deck-color="A">
            A
          </span>
          <Slider.Root
            min={-100}
            max={100}
            value={[travel]}
            onValueChange={([value]) => {
              if (value !== undefined) moveRest(value / 100);
            }}
            className="mixer-cross-slider"
          >
            <Slider.Track className="mixer-cross-rail">
              <span className="mixer-cross-center" aria-hidden />
            </Slider.Track>
            <Slider.Thumb
              className="mixer-cross-grip"
              aria-label="Crossfader"
              aria-valuetext={faderReadout}
            />
          </Slider.Root>
          <span className="mixer-endpoint" data-deck-color="B">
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
