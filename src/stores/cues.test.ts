import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import type { DeckSnapshot, LoadedTrack } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';
import { useTracksStore } from '@/stores/tracks';
import {
  clearHotCue,
  deckCues,
  pressCue,
  pressHotCue,
  releaseCue,
  startCueSync,
  useCuesStore,
} from './cues';

vi.mock('@/lib/engine/client', () => ({
  engine: {
    cue: vi.fn(() => Promise.resolve(null)),
    cueEnd: vi.fn(() => Promise.resolve(null)),
    hotCue: vi.fn(() => Promise.resolve(null)),
    hotCues: vi.fn(),
    saveHotCue: vi.fn(() => Promise.resolve(null)),
  },
  errorMessage: String,
}));

const NONE = Array.from({ length: 8 }, () => null);
const put = (trackId: number) => {
  useTracksStore.setState({
    decks: { 0: { track: { deck: 0, trackId } as LoadedTrack, pending: false } },
  });
  useEngineStore.setState({
    decks: [{ trackId, position: 96_000, sampleRate: 48_000, rate: 0 } as DeckSnapshot],
  });
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

let stop: () => void;
beforeEach(() => {
  vi.mocked(engine.hotCues).mockResolvedValue(NONE);
  stop = startCueSync();
});
afterEach(() => {
  stop();
  useTracksStore.setState({ decks: {} });
  useEngineStore.setState({ decks: [] });
  vi.clearAllMocks();
});

it('sets an empty hot cue where the track is, saves it and jumps to it from then on', async () => {
  put(5);
  pressHotCue(0, 2, 'Digit3');
  expect(engine.saveHotCue).not.toHaveBeenCalled();
  await settle();
  pressHotCue(0, 2, 'Digit3');
  await settle();
  expect(engine.saveHotCue).toHaveBeenCalledWith(0, 5, 2, 2);
  // Setting one does not hold the deck.
  releaseCue('Digit3');
  expect(engine.cueEnd).not.toHaveBeenCalled();

  pressHotCue(0, 2, 'Digit3');
  expect(engine.hotCue).toHaveBeenCalledWith(0, 2);
  releaseCue('Digit3');
  expect(engine.cueEnd).toHaveBeenCalledTimes(1);
});

it('lets the deck go back only when the last cue is released', async () => {
  vi.mocked(engine.hotCues).mockResolvedValue([4, ...NONE.slice(1)]);
  put(5);
  await settle();
  pressCue(0, 'KeyA');
  pressHotCue(0, 0, 'Digit1');
  releaseCue('KeyA');
  expect(engine.cueEnd).not.toHaveBeenCalled();
  releaseCue('Digit1');
  expect(engine.cueEnd).toHaveBeenCalledTimes(1);
});

it('clears a hot cue and shows those of the next track only', async () => {
  vi.mocked(engine.hotCues).mockResolvedValue([4, 8, ...NONE.slice(2)]);
  put(5);
  await settle();
  clearHotCue(0, 1);
  clearHotCue(0, 6);
  await settle();
  expect(vi.mocked(engine.saveHotCue).mock.calls).toEqual([[0, 5, 1, null]]);
  expect(deckCues(0)?.cues.slice(0, 2)).toEqual([4, null]);

  vi.mocked(engine.hotCues).mockResolvedValue(NONE);
  put(6);
  expect(deckCues(0)).toBeUndefined();
  await settle();
  expect(useCuesStore.getState().decks[0]).toEqual({ trackId: 6, cues: NONE });
});
