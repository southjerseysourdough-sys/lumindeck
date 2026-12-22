import type { KeyboardEvent, PointerEvent } from 'react';
import { formatTime } from '@/lib/format';
import { useEngineStore } from '@/stores/engine';
import { clearHotCue, pressCue, pressHotCue, releaseCue, useCuesStore } from '@/stores/cues';

interface CuePadsProps {
  deck: number;
  letter: string;
}

/** Presses on the way down and lets go on the way up, with the mouse, a finger or Enter. */
function holdHandlers(code: string, press: (code: string) => void) {
  const release = () => {
    releaseCue(code);
  };
  return {
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0 || event.ctrlKey) return;
      // The release arrives even if the pointer has left the pad by then.
      event.currentTarget.setPointerCapture(event.pointerId);
      press(code);
    },
    onLostPointerCapture: release,
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === 'Enter' && !event.repeat) press(code);
    },
    onKeyUp: (event: KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === 'Enter') release();
    },
    onBlur: release,
  };
}

function HotCuePad({ deck, letter, slot }: CuePadsProps & { slot: number }) {
  const seconds = useCuesStore((s) => s.decks[deck]?.cues[slot] ?? null);
  const ready = useCuesStore((s) => s.decks[deck] !== undefined);
  const number = String(slot + 1);
  const clear = () => {
    clearHotCue(deck, slot);
  };
  const hold = holdHandlers(`pad-${String(deck)}-${number}`, (code) => {
    pressHotCue(deck, slot, code);
  });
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
        {...holdHandlers(`cue-${String(deck)}`, (code) => {
          pressCue(deck, code);
        })}
      >
        Cue
      </button>
      {Array.from({ length: 8 }, (_, slot) => (
        <HotCuePad key={slot} deck={deck} letter={letter} slot={slot} />
      ))}
    </div>
  );
}
