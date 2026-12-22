import { toast } from 'sonner';
import { create } from 'zustand';
import { engine, errorMessage } from '@/lib/engine/client';
import type { DeckSnapshot } from '@/lib/engine/types';
import {
  beatAt,
  DEFAULT_LOOP_BEATS,
  loopFrom,
  secondsAt,
  snapToBeat,
  stepBeats,
} from '@/lib/performance/beats';
import { deckBeats, neededBeats } from '@/stores/beats';
import { deckSnapshot, heardSeconds } from '@/stores/engine';
import { snapping } from '@/stores/snap';

interface LoopsState {
  /** Length in beats of the next loop, or of the one that is on. 4 where missing. */
  beats: Record<number, number | undefined>;
  /** Where "In" was pressed, until "Out" is. */
  starts: Record<number, { trackId: number; seconds: number } | undefined>;
  /** Roll keys and buttons that are down. The deck is fixed when one goes down. */
  rolls: { code: string; deck: number }[];
}

export const useLoopsStore = create<LoopsState>()(() => ({ beats: {}, starts: {}, rolls: [] }));

export function loopBeats(deck: number): number {
  return useLoopsStore.getState().beats[deck] ?? DEFAULT_LOOP_BEATS;
}

/** The start put down with "In" for the track that is on the deck. */
export function loopStart(deck: number): number | undefined {
  const start = useLoopsStore.getState().starts[deck];
  return start?.trackId === deckSnapshot(deck)?.trackId ? start?.seconds : undefined;
}

function report(error: unknown): void {
  toast.error('The engine did not respond', { description: errorMessage(error) });
}

function loaded(deck: number): DeckSnapshot | undefined {
  const snapshot = deckSnapshot(deck);
  return snapshot && snapshot.trackId !== 0 ? snapshot : undefined;
}

function setBeats(deck: number, beats: number): void {
  useLoopsStore.setState((s) => ({ beats: { ...s.beats, [deck]: beats } }));
}

function setStart(deck: number, start: LoopsState['starts'][number]): void {
  useLoopsStore.setState((s) => ({ starts: { ...s.starts, [deck]: start } }));
}

function startLoop(deck: number, roll: boolean): boolean {
  const snapshot = loaded(deck);
  const beats = snapshot && neededBeats(deck);
  const how = { snap: snapping(), reverse: snapshot?.reverse ?? false };
  const span = beats && loopFrom(beats, heardSeconds(snapshot), loopBeats(deck), how);
  if (!span) return false;
  engine.setLoop(deck, span.start, span.end, roll).catch(report);
  return true;
}

/** Loops the beats from here on, or leaves the loop that is on. */
export function toggleLoop(deck: number): void {
  if (deckSnapshot(deck)?.looping) engine.exitLoop(deck).catch(report);
  else startLoop(deck, false);
}

/** Goes back into the last loop, or leaves it. */
export function reloop(deck: number): void {
  const snapshot = loaded(deck);
  if (!snapshot || snapshot.loopEnd === 0) return;
  (snapshot.looping ? engine.exitLoop(deck) : engine.reloop(deck)).catch(report);
}

/** Halves or doubles the length, also of the loop that is on. */
export function resizeLoop(deck: number, direction: -1 | 1): void {
  const beats = stepBeats(loopBeats(deck), direction);
  if (beats === loopBeats(deck)) return;
  setBeats(deck, beats);
  const snapshot = loaded(deck);
  if (!snapshot?.looping) return;
  const start = snapshot.loopStart / snapshot.sampleRate;
  const end = snapshot.loopEnd / snapshot.sampleRate;
  const at = deckBeats(deck);
  const next = at
    ? secondsAt(at, beatAt(at, start) + beats)
    : start + (end - start) * 2 ** direction;
  const rolling = useLoopsStore.getState().rolls.some((r) => r.deck === deck);
  engine.setLoop(deck, start, next, rolling).catch(report);
}

function spot(deck: number, snapshot: DeckSnapshot): number {
  const now = heardSeconds(snapshot);
  return snapping() ? snapToBeat(deckBeats(deck), now) : now;
}

/** Shows the length of a loop that was not made with it. */
export function showLoopLength(deck: number, start: number, end: number): void {
  const beats = deckBeats(deck);
  if (!beats) return;
  // A thousandth of a beat is beyond what a grid can tell.
  const length = beatAt(beats, end) - beatAt(beats, start);
  setBeats(deck, Math.round(length * 1000) / 1000);
}

/** Puts the start of a loop here, on the nearest beat with snap on. */
export function loopIn(deck: number): void {
  const snapshot = loaded(deck);
  if (!snapshot) return;
  const seconds = spot(deck, snapshot);
  setStart(deck, { trackId: snapshot.trackId, seconds });
}

/**
 * Closes the loop that "In" began. With snap it is a whole number of beats long. In reverse, "In" is
 * the later end.
 */
export function loopOut(deck: number): void {
  const snapshot = loaded(deck);
  const from = loopStart(deck);
  if (!snapshot || from === undefined) return;
  const beats = deckBeats(deck);
  const to = spot(deck, snapshot);
  let start = snapshot.reverse ? Math.min(from, to) : from;
  let end = snapshot.reverse ? Math.max(from, to) : to;
  if (beats && snapping()) {
    const [a, b] = [beatAt(beats, start), beatAt(beats, end)];
    const length = Math.max(1, Math.round(b - a));
    if (snapshot.reverse) start = Math.max(0, secondsAt(beats, b - length));
    else end = secondsAt(beats, a + length);
  }
  if (end <= start) return;
  showLoopLength(deck, start, end);
  setStart(deck, undefined);
  engine.setLoop(deck, start, end, false).catch(report);
}

/** Loops while held; the track carries on underneath. `code` names the key or button. */
export function pressRoll(deck: number, code: string): void {
  if (!startLoop(deck, true)) return;
  useLoopsStore.setState((s) => ({
    rolls: [...s.rolls.filter((r) => r.code !== code), { code, deck }],
  }));
}

export function releaseRoll(code: string): void {
  const { rolls } = useLoopsStore.getState();
  const released = rolls.find((r) => r.code === code);
  if (!released) return;
  const left = rolls.filter((r) => r !== released);
  useLoopsStore.setState({ rolls: left });
  if (!left.some((r) => r.deck === released.deck)) engine.endRoll(released.deck).catch(report);
}

export function releaseRolls(): void {
  for (const { code } of useLoopsStore.getState().rolls) releaseRoll(code);
}

/** Jumps back or ahead by the loop length without losing the beat. */
export function beatJump(deck: number, direction: -1 | 1): void {
  const snapshot = loaded(deck);
  const beats = snapshot && neededBeats(deck);
  if (!beats) return;
  const now = heardSeconds(snapshot);
  const to = secondsAt(beats, beatAt(beats, now) + direction * loopBeats(deck));
  engine.beatJump(deck, to - now).catch(report);
}
