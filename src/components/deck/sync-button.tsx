import { useHasBeats } from '@/stores/beats';
import { useEngineStore } from '@/stores/engine';
import { toggleSync } from '@/stores/sync';

/** The sync switch. It reads "Lead" on the deck the others follow. */
export function SyncButton({ deck, letter }: { deck: number; letter: string }) {
  const on = useEngineStore((s) => s.decks[deck]?.sync ?? false);
  const leading = useEngineStore((s) => s.decks[deck]?.leading ?? false);
  const loaded = useEngineStore((s) => (s.decks[deck]?.trackId ?? 0) !== 0);
  const hasBeats = useHasBeats(deck);
  let title = 'Follow the tempo and beat of the other deck (S)';
  if (leading) title = 'The other deck follows this one';
  else if (on) title = 'In sync (S). Moving the pitch fader also ends it.';
  return (
    <button
      type="button"
      className="gear-sync"
      aria-pressed={on}
      aria-label={`Deck ${letter} sync${leading ? ', leading' : ''}`}
      aria-keyshortcuts="S"
      data-leading={leading || undefined}
      title={title}
      disabled={!on && !(loaded && hasBeats)}
      onClick={() => {
        toggleSync(deck);
      }}
    >
      {leading ? 'Lead' : 'Sync'}
    </button>
  );
}
