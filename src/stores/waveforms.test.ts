import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { engine } from '@/lib/engine/client';
import type { LoadedTrack } from '@/lib/engine/types';
import { useTracksStore } from '@/stores/tracks';
import { deckWaveform, startWaveformSync, useFactsStore, useProgressStore } from './waveforms';

vi.mock('@/lib/engine/client', () => ({
  engine: { waveform: vi.fn(), trackFacts: vi.fn() },
  errorMessage: String,
}));

const put = (trackId: number | null) => {
  const track =
    trackId === null
      ? null
      : ({ deck: 0, trackId, info: { durationSeconds: 0.02 } } as LoadedTrack);
  useTracksStore.setState({ decks: { 0: { track, pending: false } } });
};
const reply = (...bytes: number[]) => Promise.resolve(Uint8Array.from(bytes).buffer);

let stop: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(engine.trackFacts).mockResolvedValue({ tempo: null, key: null, loudness: null });
  stop = startWaveformSync();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.resetAllMocks();
  useTracksStore.setState({ decks: {} });
});

it('asks for the rest until the track is done, then stops asking', async () => {
  vi.mocked(engine.waveform)
    .mockReturnValueOnce(reply(0, 1, 2, 3, 4, 5, 6))
    .mockReturnValueOnce(reply(1, 7, 8, 9));
  put(5);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(vi.mocked(engine.waveform).mock.calls).toEqual([
    [0, 5, 0],
    [0, 5, 2],
  ]);
  expect(deckWaveform(0)).toMatchObject({ trackId: 5, bins: { count: 3, complete: true } });
});

it('a new track replaces the old waveform at once and a late reply does not touch it', async () => {
  let answerLate: (value: ArrayBuffer) => void = () => undefined;
  vi.mocked(engine.waveform)
    .mockReturnValueOnce(new Promise((resolve) => (answerLate = resolve)))
    .mockReturnValue(reply(1, 9, 9, 9));
  put(5);
  put(6);
  answerLate(Uint8Array.of(1, 1, 1, 1, 1, 1, 1).buffer);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(deckWaveform(0)).toMatchObject({ trackId: 6, bins: { count: 1 } });
  put(null);
  expect(deckWaveform(0)).toBeUndefined();
});

it('shows the facts once they are known and forgets them on eject', async () => {
  const facts = { tempo: { bpm: 126, beats: [0.5, 1], firstBar: 0 }, key: null, loudness: -9 };
  vi.mocked(engine.waveform).mockReturnValue(reply(1, 1, 1, 1));
  vi.mocked(engine.trackFacts).mockResolvedValueOnce(null).mockResolvedValueOnce(facts);
  put(5);
  expect(useFactsStore.getState().decks[0]).toBeNull();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(useFactsStore.getState().decks[0]).toEqual(facts);
  expect(engine.trackFacts).toHaveBeenCalledTimes(2);
  put(null);
  expect(useFactsStore.getState().decks[0]).toBeUndefined();
});

it('stops waiting when the analysis fails', async () => {
  vi.mocked(engine.waveform).mockReturnValue(reply(1, 1, 1, 1));
  vi.mocked(engine.trackFacts).mockRejectedValue('broken');
  put(5);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(useFactsStore.getState().decks[0]).toEqual({ tempo: null, key: null, loudness: null });
});

it('tells how much of the track has been listened to', async () => {
  vi.mocked(engine.waveform)
    .mockReturnValueOnce(reply(0))
    .mockReturnValueOnce(reply(0, 1, 2, 3))
    .mockReturnValueOnce(reply(1, 4, 5, 6, 7, 8, 9, 1, 2, 3));
  vi.mocked(engine.trackFacts).mockResolvedValue(null);
  put(5);
  const progress = () => useProgressStore.getState().decks[0];
  expect(progress()).toBe(0);
  await vi.advanceTimersByTimeAsync(20);
  expect(progress()).toBe(25);
  await vi.advanceTimersByTimeAsync(80);
  expect(progress()).toBeNull();
});
