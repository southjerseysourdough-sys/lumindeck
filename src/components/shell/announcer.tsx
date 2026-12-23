import { useTracksStore } from '@/stores/tracks';

/** Tells a screen reader what came onto a deck, which can take a while after it was asked for. */
export function Announcer({ deckCount }: { deckCount: number }) {
  return (
    <>
      {['A', 'B'].slice(0, deckCount).map((letter, deck) => (
        <DeckNews key={letter} deck={deck} letter={letter} />
      ))}
    </>
  );
}

function DeckNews({ deck, letter }: { deck: number; letter: string }) {
  const title = useTracksStore((s) => {
    const track = s.decks[deck]?.track;
    return track ? track.info.title || 'Untitled' : null;
  });
  return (
    <p role="status" className="sr-only">
      {title !== null && `Deck ${letter}: ${title} is loaded`}
    </p>
  );
}
