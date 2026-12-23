import { OctagonMinus, Rewind, RotateCcw } from 'lucide-react';
import { useEngineStore } from '@/stores/engine';
import { useKeyLabels } from '@/stores/keys';
import { brake, spinback, toggleReverse } from '@/stores/motor';

/** Reverse, brake and spinback. */
export function MotorButtons({ deck, letter }: { deck: number; letter: string }) {
  const loaded = useEngineStore((s) => (s.decks[deck]?.trackId ?? 0) !== 0);
  const keys = useKeyLabels();
  const reverse = useEngineStore((s) => s.decks[deck]?.reverse ?? false);
  // A record that is still sliding can be picked up again.
  const moving = useEngineStore((s) => {
    const now = s.decks[deck];
    return now !== undefined && (now.playing || now.rate !== 0);
  });
  return (
    <div className="gear-motor">
      <button
        type="button"
        aria-pressed={reverse}
        aria-label={`Deck ${letter} reverse`}
        aria-keyshortcuts={keys('reverse').aria}
        title={`Play backwards${keys('reverse').hint}`}
        disabled={!loaded}
        onClick={() => {
          toggleReverse(deck);
        }}
      >
        <Rewind aria-hidden />
      </button>
      <button
        type="button"
        aria-label={`Deck ${letter} brake`}
        aria-keyshortcuts={keys('brake').aria}
        title={`Brake: slow to a stop${keys('brake').hint}. Press again to pick the record up.`}
        disabled={!moving}
        onClick={() => {
          brake(deck);
        }}
      >
        <OctagonMinus aria-hidden />
      </button>
      <button
        type="button"
        aria-label={`Deck ${letter} spinback`}
        aria-keyshortcuts={keys('spinback').aria}
        title={`Spin the record back and stop${keys('spinback').hint}. Press again to pick it up.`}
        disabled={!moving}
        onClick={() => {
          spinback(deck);
        }}
      >
        <RotateCcw aria-hidden />
      </button>
    </div>
  );
}
