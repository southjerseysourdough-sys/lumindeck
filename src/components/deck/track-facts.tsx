import { useEngineStore } from '@/stores/engine';
import { useFactsStore, useNotationStore, useProgressStore } from '@/stores/waveforms';
import { formatKey, transpose } from '@/lib/performance/key';
import { formatTrim, matchingTrim } from '@/lib/performance/loudness';
import { setTrim, useTrim } from '@/stores/tone';

interface DeckProps {
  deck: number;
  letter: string;
}

/** How far the analysis is. The bar fills while the track is read, then pulses for beat and key. */
function Progress({ deck, letter }: DeckProps) {
  const percent = useProgressStore((s) => s.decks[deck]) ?? null;
  return (
    <span className="deck-fact-wait">
      <span aria-hidden>Analysing</span>
      <progress aria-label={`Deck ${letter} analysis`} max={100} value={percent ?? undefined} />
    </span>
  );
}

/**
 * The trim that makes this track as loud as every other one. It is only an offer: a click sets the
 * channel's trim, and it lights while the trim is there.
 */
function TrimMatch({ deck, letter, loudness }: DeckProps & { loudness: number }) {
  const match = matchingTrim(loudness);
  const matched = Math.abs(useTrim(deck) - match) < 0.05;
  const text = formatTrim(match);
  return (
    <span className="deck-fact deck-fact-trim">
      <span className="deck-fact-label">Trim</span>
      <button
        type="button"
        data-off={!matched || undefined}
        aria-pressed={matched}
        aria-label={`Match loudness: set channel ${letter} trim to ${text} dB`}
        title={`Track loudness ${loudness.toFixed(1)} LUFS. Click to set the trim to ${text} dB, so it plays as loud as other matched tracks.`}
        onClick={() => {
          setTrim(deck, match);
        }}
      >
        {text}
      </button>
    </span>
  );
}

/**
 * Tempo as it plays now, pitch included, and the key as it sounds, key shift included. Clicking the
 * key switches both decks between wheel numbers and note names.
 */
export function TrackFacts({ deck, letter }: DeckProps) {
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
        {/* Not read out by itself: it changes all the time while the pitch moves. */}
        <output aria-live="off" aria-label={`Deck ${letter} tempo`} title={tempoHint}>
          {playing ?? none}
        </output>
      </span>
      {waiting && <Progress deck={deck} letter={letter} />}
      {facts?.loudness != null && (
        <TrimMatch deck={deck} letter={letter} loudness={facts.loudness} />
      )}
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
