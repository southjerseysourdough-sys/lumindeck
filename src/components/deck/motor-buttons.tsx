import { OctagonMinus, Rewind, RotateCcw } from 'lucide-react';
import { useEngineStore } from '@/stores/engine';
import { brake, spinback, toggleReverse } from '@/stores/motor';

/** Reverse, brake and spinback. */
export function MotorButtons({ deck, letter }: { deck: number; letter: string }) {
  const loaded = useEngineStore((s) => (s.decks[deck]?.trackId ?? 0) !== 0);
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
        aria-keyshortcuts="Y"
        title="Play backwards (Y)"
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
        aria-keyshortcuts="B"
        title="Brake: slow to a stop (B). Press again to pick the record up."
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
        aria-keyshortcuts="V"
        title="Spin the record back and stop (V). Press again to pick it up."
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
