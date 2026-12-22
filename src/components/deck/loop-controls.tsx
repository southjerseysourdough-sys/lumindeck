import { ChevronLeft, ChevronRight, Repeat } from 'lucide-react';
import { formatBeats, DEFAULT_LOOP_BEATS, MAX_BEATS, MIN_BEATS } from '@/lib/performance/beats';
import { useEngineStore } from '@/stores/engine';
import {
  beatJump,
  loopIn,
  loopOut,
  pressRoll,
  releaseRoll,
  reloop,
  resizeLoop,
  toggleLoop,
  useLoopsStore,
} from '@/stores/loops';
import { useFactsStore } from '@/stores/waveforms';
import { holdHandlers } from './hold';

/** Beat loops, loop in and out, roll and beat jump. The length counts for all of them. */
export function LoopControls({ deck, letter }: { deck: number; letter: string }) {
  const trackId = useEngineStore((s) => s.decks[deck]?.trackId ?? 0);
  const looping = useEngineStore((s) => s.decks[deck]?.looping ?? false);
  const hasLoop = useEngineStore((s) => (s.decks[deck]?.loopEnd ?? 0) > 0);
  const hasBeats = useFactsStore((s) => (s.decks[deck]?.tempo?.beats.length ?? 0) > 1);
  const beats = useLoopsStore((s) => s.beats[deck] ?? DEFAULT_LOOP_BEATS);
  const rolling = useLoopsStore((s) => s.rolls.some((r) => r.deck === deck));
  const began = useLoopsStore((s) => s.starts[deck]?.trackId === trackId);
  const loaded = trackId !== 0;
  const length = formatBeats(beats);
  const code = `roll-${String(deck)}`;
  const roll = holdHandlers(
    () => {
      pressRoll(deck, code);
    },
    () => {
      releaseRoll(code);
    },
  );
  return (
    <div className="gear-loop-row" role="group" aria-label={`Deck ${letter} loops`}>
      <button
        type="button"
        className="gear-loop-main"
        aria-pressed={looping && !rolling}
        aria-label={`Deck ${letter} loop`}
        aria-keyshortcuts="Q"
        title={`Loop ${length} beats from here, or leave the loop (Q)`}
        disabled={!looping && !(loaded && hasBeats)}
        onClick={() => {
          toggleLoop(deck);
        }}
      >
        Loop
      </button>
      <button
        type="button"
        aria-label={`Deck ${letter} halve the loop`}
        aria-keyshortcuts="W"
        title="Half as long (W)"
        disabled={beats / 2 < MIN_BEATS}
        onClick={() => {
          resizeLoop(deck, -1);
        }}
      >
        −
      </button>
      <output aria-label={`Deck ${letter} loop length in beats`} title="Loop length in beats">
        {length}
      </output>
      <button
        type="button"
        aria-label={`Deck ${letter} double the loop`}
        aria-keyshortcuts="E"
        title="Twice as long (E)"
        disabled={beats * 2 > MAX_BEATS}
        onClick={() => {
          resizeLoop(deck, 1);
        }}
      >
        +
      </button>
      <button
        type="button"
        data-lit={began || undefined}
        aria-label={`Deck ${letter} loop in`}
        aria-keyshortcuts="I"
        title="Start a loop here (I)"
        disabled={!loaded}
        onClick={() => {
          loopIn(deck);
        }}
      >
        In
      </button>
      <button
        type="button"
        aria-label={`Deck ${letter} loop out`}
        aria-keyshortcuts="O"
        title="End the loop here and repeat it (O)"
        disabled={!loaded || !began}
        onClick={() => {
          loopOut(deck);
        }}
      >
        Out
      </button>
      <button
        type="button"
        aria-label={`Deck ${letter} ${looping ? 'leave the loop' : 'back into the last loop'}`}
        aria-keyshortcuts="R"
        title="Back into the last loop, or out of it (R)"
        disabled={!hasLoop}
        onClick={() => {
          reloop(deck);
        }}
      >
        <Repeat aria-hidden />
      </button>
      <button
        type="button"
        data-lit={rolling || undefined}
        aria-label={`Deck ${letter} roll`}
        aria-keyshortcuts="T"
        title={`Roll: loop ${length} beats while held, then carry on where the track would be (T)`}
        disabled={!loaded || !hasBeats}
        {...roll}
      >
        Roll
      </button>
      <button
        type="button"
        aria-label={`Deck ${letter} jump back`}
        aria-keyshortcuts="ArrowLeft"
        title={`Jump back ${length} beats (←)`}
        disabled={!loaded || !hasBeats}
        onClick={() => {
          beatJump(deck, -1);
        }}
      >
        <ChevronLeft aria-hidden />
      </button>
      <button
        type="button"
        aria-label={`Deck ${letter} jump ahead`}
        aria-keyshortcuts="ArrowRight"
        title={`Jump ahead ${length} beats (→)`}
        disabled={!loaded || !hasBeats}
        onClick={() => {
          beatJump(deck, 1);
        }}
      >
        <ChevronRight aria-hidden />
      </button>
    </div>
  );
}
