import { formatTime } from '@/lib/format';
import { useEngineStore } from '@/stores/engine';
import { clearHotCue, pressCue, pressHotCue, releaseCue, useCuesStore } from '@/stores/cues';
import { holdHandlers } from './hold';

interface CuePadsProps {
  deck: number;
  letter: string;
}

function HotCuePad({ deck, letter, slot }: CuePadsProps & { slot: number }) {
  const seconds = useCuesStore((s) => s.decks[deck]?.cues[slot] ?? null);
  const ready = useCuesStore((s) => s.decks[deck] !== undefined);
  const number = String(slot + 1);
  const clear = () => {
    clearHotCue(deck, slot);
  };
  const code = `pad-${String(deck)}-${number}`;
  const hold = holdHandlers(
    () => {
      pressHotCue(deck, slot, code);
    },
    () => {
      releaseCue(code);
    },
  );
  return (
    <button
      type="button"
      className="gear-pad"
      style={{ '--cue': `var(--cue-${number})` } as React.CSSProperties}
      data-set={seconds !== null || undefined}
      disabled={!ready}
      aria-label={
        seconds === null
          ? `Deck ${letter}: set hot cue ${number}`
          : `Deck ${letter}: hot cue ${number} at ${formatTime(seconds)}`
      }
      aria-keyshortcuts={number}
      title={
        seconds === null
          ? `Set hot cue ${number} here (${number})`
          : `Hot cue ${number} at ${formatTime(seconds)} (${number}). Ctrl+${number} or right-click clears it.`
      }
      {...hold}
      onKeyDown={(event) => {
        if (event.key === 'Delete') clear();
        hold.onKeyDown(event);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        clear();
      }}
    >
      {number}
    </button>
  );
}

/** The cue button and eight hot cues. */
export function CuePads({ deck, letter }: CuePadsProps) {
  const loaded = useEngineStore((s) => (s.decks[deck]?.trackId ?? 0) !== 0);
  const previewing = useEngineStore((s) => s.decks[deck]?.previewing ?? false);
  const code = `cue-${String(deck)}`;
  const hold = holdHandlers(
    () => {
      pressCue(deck, code);
    },
    () => {
      releaseCue(code);
    },
  );
  return (
    <div className="gear-pads" role="group" aria-label={`Deck ${letter} cues`}>
      <button
        type="button"
        className="gear-pad gear-pad-cue"
        data-set={previewing || undefined}
        disabled={!loaded}
        aria-label={`Deck ${letter} cue`}
        aria-keyshortcuts="A"
        title="Cue (A). Stopped: puts the cue here, or plays from it while held. Playing: goes back to it."
        {...hold}
      >
        Cue
      </button>
      {Array.from({ length: 8 }, (_, slot) => (
        <HotCuePad key={slot} deck={deck} letter={letter} slot={slot} />
      ))}
    </div>
  );
}
