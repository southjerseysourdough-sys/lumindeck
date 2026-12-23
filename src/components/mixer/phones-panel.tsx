import { Headphones } from 'lucide-react';
import { ToggleGroup } from 'radix-ui';
import { toast } from 'sonner';
import { Knob } from '@/components/ui/knob';
import { engine, errorMessage } from '@/lib/engine/client';
import type { MixerControl, PhonesOutput } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';
import { useKeyLabels } from '@/stores/keys';
import {
  setPhonesLevel,
  setPhonesMix,
  togglePhonesCue,
  usePhonesLevel,
  usePhonesMix,
} from '@/stores/tone';

const OUTPUTS: { value: PhonesOutput; name: string; label: string; title: string }[] = [
  { value: 'off', name: 'Off', label: 'Headphones off', title: 'No headphone sound' },
  {
    value: 'split',
    name: 'Split',
    label: 'Split the stereo output',
    title: 'Left: master. Right: headphones. Both in mono, for a splitter cable.',
  },
  {
    value: 'outputs34',
    name: '3/4',
    label: 'Outputs 3 and 4',
    title: 'Headphones on outputs 3 and 4 of this device',
  },
];

/** Mix knob: 0 is only the cued channels, 1 only the master. */
function formatMix(mix: number): string {
  if (mix === 0.5) return 'Even';
  if (mix === 0) return 'Cue';
  if (mix === 1) return 'Master';
  return mix < 0.5
    ? `Cue +${String(Math.round((1 - mix * 2) * 100))}`
    : `Mst +${String(Math.round((mix * 2 - 1) * 100))}`;
}

function send(control: MixerControl) {
  engine.setMixer(control).catch((error: unknown) => {
    toast.error('Could not change the headphones', { description: errorMessage(error) });
  });
}

/**
 * Sends a channel to the headphones before its fader. Shows what the engine is doing, because
 * another output device can take the headphones away.
 */
export function CueButton({ deck, letter }: { deck: number; letter: string }) {
  const keys = useKeyLabels()('phonesCue');
  const on = useEngineStore((s) => s.mixer?.channels[deck]?.cue ?? false);
  const routed = useEngineStore((s) => (s.mixer?.phones.output ?? 'off') !== 'off');
  return (
    <button
      type="button"
      className="gear-kill gear-cue"
      aria-label={`Channel ${letter} in the headphones`}
      aria-pressed={on}
      disabled={!routed}
      aria-keyshortcuts={keys.aria}
      title={
        routed
          ? `Hear this channel in the headphones${keys.hint}`
          : 'Choose a headphone output first'
      }
      onClick={() => {
        togglePhonesCue(deck);
      }}
    >
      <Headphones aria-hidden />
    </button>
  );
}

/** Headphone output, the balance between cued channels and master, and volume. */
export function PhonesPanel() {
  const output = useEngineStore((s) => s.mixer?.phones.output ?? 'off');
  const channels = useEngineStore((s) => s.appInfo?.output.info?.channels ?? 2);
  const mix = usePhonesMix();
  const level = usePhonesLevel();

  return (
    <section className="gear-phones" aria-label="Headphones">
      <h3 className="gear-legend">
        <Headphones aria-hidden />
        <span>Phones</span>
      </h3>
      <ToggleGroup.Root
        type="single"
        value={output}
        onValueChange={(value) => {
          const next = OUTPUTS.find((o) => o.value === value);
          if (next) send({ type: 'phonesOutput', output: next.value });
        }}
        aria-label="Headphone output"
        className="gear-assign"
      >
        {OUTPUTS.filter((o) => o.value !== 'outputs34' || channels >= 4).map((o) => (
          <ToggleGroup.Item
            key={o.value}
            value={o.value}
            aria-label={o.label}
            title={o.title}
            className="gear-assign-key"
          >
            {o.name}
          </ToggleGroup.Item>
        ))}
      </ToggleGroup.Root>
      <Knob
        label="Headphone mix, cue to master"
        legend="Mix"
        min={0}
        max={1}
        resetValue={0.5}
        step={0.05}
        fineStep={0.01}
        format={formatMix}
        value={mix}
        onValueChange={(value) => {
          setPhonesMix(0, value);
        }}
      />
      <Knob
        label="Headphone level"
        legend="Level"
        min={-60}
        max={0}
        resetValue={-12}
        value={level}
        onValueChange={(db) => {
          setPhonesLevel(0, db);
        }}
      />
    </section>
  );
}
