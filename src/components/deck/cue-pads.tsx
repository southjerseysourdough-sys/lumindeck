import { Repeat } from 'lucide-react';
import { formatTime } from '@/lib/format';
import { useEngineStore } from '@/stores/engine';
import { clearHotCue, pressCue, pressHotCue, releaseCue, useCuesStore } from '@/stores/cues';
import { holdHandlers } from './hold';

interface CuePadsProps {
  deck: number;
  letter: string;
}

function HotCuePad({ deck, letter, slot }: CuePadsProps & { slot: number }) {
  const cue = useCuesStore((s) => s.decks[deck]?.cues[slot] ?? null);
  const ready = useCuesStore((s) => s.decks[deck] !== undefined);
  const number = String(slot + 1);
  const what = cue?.end == null ? 'hot cue' : 'loop';
  const at = cue ? formatTime(cue.seconds) : '';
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
      data-set={cue !== null || undefined}
      data-loop={what === 'loop' || undefined}
      disabled={!ready}
      aria-label={
        cue ? `Deck ${letter}: ${what} ${number} at ${at}` : `Deck ${letter}: set hot cue ${number}`
      }
      aria-keyshortcuts={number}
      title={
        cue
          ? `${what === 'loop' ? 'Loop' : 'Hot cue'} ${number} at ${at} (${number}). Ctrl+${number} or right-click clears it.`
          : `Set hot cue ${number} here, or save the loop that is on (${number})`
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
      {what === 'loop' && <Repeat aria-hidden />}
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
