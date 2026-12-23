import { useEffect, useRef } from 'react';
import { Repeat } from 'lucide-react';
import { formatTime } from '@/lib/format';
import { pulse } from '@/lib/motion';
import { useEngineStore } from '@/stores/engine';
import { useKeyLabels } from '@/stores/keys';
import type { CommandId } from '@/lib/performance/keymap';
import { clearHotCue, pressCue, pressHotCue, releaseCue, useCuesStore } from '@/stores/cues';
import { holdHandlers } from './hold';

interface CuePadsProps {
  deck: number;
  letter: string;
}

function HotCuePad({ deck, letter, slot }: CuePadsProps & { slot: number }) {
  const cue = useCuesStore((s) => s.decks[deck]?.cues[slot] ?? null);
  const ready = useCuesStore((s) => s.decks[deck] !== undefined);
  const trackId = useCuesStore((s) => s.decks[deck]?.trackId);
  const pad = useRef<HTMLButtonElement>(null);
  const before = useRef({ trackId, set: cue !== null });
  const set = cue !== null;
  // Only what is set by hand, not the cues a track brings along.
  useEffect(() => {
    if (set && !before.current.set && before.current.trackId === trackId) pulse(pad.current);
    before.current = { trackId, set };
  }, [set, trackId]);
  const number = String(slot + 1);
  const { names, hint, aria } = useKeyLabels()(`hotCue${number}` as CommandId);
  const clearKeys = names[0] === undefined ? 'Right-click' : `Ctrl+${names[0]} or right-click`;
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
      ref={pad}
      type="button"
      className="gear-pad"
      style={{ '--cue': `var(--cue-${number})` } as React.CSSProperties}
      data-set={cue !== null || undefined}
      data-loop={what === 'loop' || undefined}
      disabled={!ready}
      aria-label={
        cue ? `Deck ${letter}: ${what} ${number} at ${at}` : `Deck ${letter}: set hot cue ${number}`
      }
      aria-keyshortcuts={aria}
      title={
        cue
          ? `${what === 'loop' ? 'Loop' : 'Hot cue'} ${number} at ${at}${hint}. ${clearKeys} clears it.`
          : `Set hot cue ${number} here, or save the loop that is on${hint}`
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
  const { hint, aria } = useKeyLabels()('cue');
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
        aria-keyshortcuts={aria}
        title={`Cue${hint}. Stopped: puts the cue here, or plays from it while held. Playing: goes back to it.`}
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
