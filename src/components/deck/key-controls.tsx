import { useEngineControl } from '@/hooks/use-engine-control';
import { engine } from '@/lib/engine/client';
import { formatSemitones, MAX_KEY_SHIFT } from '@/lib/performance/key';
import { useEngineStore } from '@/stores/engine';
import { useKeyLabels } from '@/stores/keys';
import { toggleKeyLock } from '@/stores/tone';
import { MotorButtons } from './motor-buttons';
import { SyncButton } from './sync-button';

interface KeyControlsProps {
  deck: number;
  letter: string;
}

function LiveKeyControls({ deck, letter, initial }: KeyControlsProps & { initial: number }) {
  const lock = useEngineStore((s) => s.decks[deck]?.keyLock ?? false);
  const lockKeys = useKeyLabels()('keyLock');
  const [shift, setShift] = useEngineControl(
    initial,
    (semitones: number) => engine.setKeyShift(deck, semitones),
    'Could not change the key',
  );

  return (
    <div className="gear-key-row" role="group" aria-label={`Deck ${letter} sync, key and motor`}>
      <SyncButton deck={deck} letter={letter} />
      <button
        type="button"
        className="gear-key-lock"
        aria-pressed={lock}
        aria-label={`Deck ${letter} key lock`}
        aria-keyshortcuts={lockKeys.aria}
        title={`Keep the key when the tempo changes${lockKeys.hint}`}
        onClick={() => {
          toggleKeyLock(deck);
        }}
      >
        Key<span> lock</span>
      </button>
      <MotorButtons deck={deck} letter={letter} />
      <div className="gear-key-shift">
        <span className="gear-legend" aria-hidden>
          Shift
        </span>
        <button
          type="button"
          aria-label={`Deck ${letter} key down a semitone`}
          disabled={shift <= -MAX_KEY_SHIFT}
          onClick={() => {
            setShift(shift - 1);
          }}
        >
          −
        </button>
        <output aria-label={`Deck ${letter} key shift`} title="Double-click for the original key">
          <span
            onDoubleClick={() => {
              setShift(0);
            }}
          >
            {formatSemitones(shift)}
          </span>
        </output>
        <button
          type="button"
          aria-label={`Deck ${letter} key up a semitone`}
          disabled={shift >= MAX_KEY_SHIFT}
          onClick={() => {
            setShift(shift + 1);
          }}
        >
          +
        </button>
      </div>
    </div>
  );
}

/** Key lock and key shift. They appear once the engine has reported what it is doing. */
export function KeyControls({ deck, letter }: KeyControlsProps) {
  const ready = useEngineStore((s) => s.decks[deck] !== undefined);
  const now = useEngineStore.getState().decks[deck];
  return ready && now ? (
    <LiveKeyControls deck={deck} letter={letter} initial={now.keyShift} />
  ) : null;
}
