import { Button } from '@/components/ui/button';
import { Choice, ChoiceGroup } from '@/components/ui/choice';
import type { KeyNotation } from '@/lib/performance/key';
import type { WaveColors } from '@/lib/waveform/draw';
import { useEngineStore } from '@/stores/engine';
import { useSettingsStore } from '@/stores/settings';
import { useNotationStore, useWaveColorStore } from '@/stores/waveforms';
import { useWelcomeStore } from '@/stores/welcome';
import { SettingsFooter, SettingsHeader } from './settings-page';

const COLORS: { colors: WaveColors; title: string; detail: string }[] = [
  { colors: 'deck', title: 'One for each deck', detail: 'Deck A is amber, deck B is blue.' },
  { colors: 'bands', title: 'One for each band', detail: 'Lows red, mids green, highs white.' },
];

const NOTATIONS: { notation: KeyNotation; title: string; detail: string }[] = [
  { notation: 'camelot', title: 'Wheel numbers', detail: '8A, 8B. Neighbours mix well.' },
  { notation: 'standard', title: 'Note names', detail: 'Am, C.' },
];

/** How waveforms and keys look, and what version this is. */
export function DisplaySettings() {
  const app = useEngineStore((s) => s.appInfo);
  const colors = useWaveColorStore((s) => s.colors);
  const notation = useNotationStore((s) => s.notation);
  const close = useSettingsStore((s) => s.close);
  const welcome = useWelcomeStore((s) => s.show);
  return (
    <>
      <SettingsHeader title="Display">
        <p className="text-sm text-fg-muted">Changes work right away.</p>
      </SettingsHeader>
      <div className="flex min-h-0 flex-col gap-5 overflow-auto p-4">
        <ChoiceGroup legend="Waveform colours">
          <div className="grid grid-cols-2 gap-2">
            {COLORS.map((choice) => (
              <Choice
                key={choice.colors}
                group="colors"
                checked={colors === choice.colors}
                onSelect={() => {
                  useWaveColorStore.setState({ colors: choice.colors });
                }}
                title={choice.title}
                detail={choice.detail}
              />
            ))}
          </div>
        </ChoiceGroup>
        <ChoiceGroup legend="Musical keys">
          <div className="grid grid-cols-2 gap-2">
            {NOTATIONS.map((choice) => (
              <Choice
                key={choice.notation}
                group="notation"
                checked={notation === choice.notation}
                onSelect={() => {
                  useNotationStore.setState({ notation: choice.notation });
                }}
                title={choice.title}
                detail={choice.detail}
              />
            ))}
          </div>
        </ChoiceGroup>
      </div>
      <SettingsFooter>
        <Button
          variant="ghost"
          onClick={() => {
            close();
            welcome();
          }}
        >
          Show the welcome again
        </Button>
        <p className="flex-1 text-xs text-fg-muted">{app && `${app.name} ${app.version}`}</p>
        <Button onClick={close}>Done</Button>
      </SettingsFooter>
    </>
  );
}
