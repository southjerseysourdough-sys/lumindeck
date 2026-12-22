import { useEngineStore } from '@/stores/engine';
import { useFactsStore, useNotationStore } from '@/stores/waveforms';
import { formatKey, transpose } from '@/lib/performance/key';

/**
 * Tempo as it plays now, pitch included, and the key as it sounds, key shift included. Clicking the
 * key switches both decks between wheel numbers and note names.
 */
export function TrackFacts({ deck, letter }: { deck: number; letter: string }) {
  const facts = useFactsStore((s) => s.decks[deck]);
  const bpm = facts?.tempo?.bpm;
  // Selected as text: the engine reports 60 times a second and this rarely changes.
  const playing = useEngineStore((s) =>
    bpm === undefined ? null : (bpm * (s.decks[deck]?.pitch ?? 1)).toFixed(2),
  );
  const shift = useEngineStore((s) => s.decks[deck]?.keyShift ?? 0);
  const { notation, toggle } = useNotationStore();
  const waiting = facts === null;
  const none = waiting ? '…' : '–';
  let tempoHint: string | undefined;
  if (bpm !== undefined) tempoHint = `Track tempo ${bpm.toFixed(2)} BPM`;
  else if (facts) tempoHint = 'No steady beat found';
  const key = facts?.key ? formatKey(transpose(facts.key, shift), notation) : null;

  return (
    <div className="deck-facts" aria-busy={waiting}>
      <span className="deck-fact">
        <span className="deck-fact-label">BPM</span>
        <output aria-label={`Deck ${letter} tempo`} title={tempoHint}>
          {playing ?? none}
        </output>
      </span>
      {waiting && <span className="deck-fact-wait">Analysing</span>}
      <span className="deck-fact">
        <span className="deck-fact-label">Key</span>
        {key ? (
          <button
            type="button"
            aria-label={`Deck ${letter} key ${key}`}
            title={notation === 'camelot' ? 'Show note names' : 'Show wheel numbers'}
            onClick={toggle}
          >
            {key}
          </button>
        ) : (
          <output
            aria-label={`Deck ${letter} key`}
            title={facts ? 'No clear key found' : undefined}
          >
            {none}
          </output>
        )}
      </span>
    </div>
  );
}
