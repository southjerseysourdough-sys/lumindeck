import type { MidiMessage } from '@/lib/engine/types';
import { engine, errorMessage } from '@/lib/engine/client';
import { Nudger } from '@/lib/performance/nudger';
import { CONTROLLER } from '@/lib/performance/perform';
import { ScratchLink } from '@/lib/performance/scratch';
import { deckSnapshot } from '@/stores/engine';
import { platterMode } from '@/stores/platter';
import { toast } from 'sonner';

/**
 * How a wheel says which way it turns. `offset`: 65 is a step forward and 63 one back. `wrapped`: 1 is
 * a step forward and 127 one back.
 */
export type JogCoding = 'offset' | 'wrapped';

export interface JogFeel {
  coding: JogCoding;
  /** For one turn forward. Negative if the wheel counts the other way. */
  steps: number;
}

export function jogSteps(value: number, coding: JogCoding): number {
  if (coding === 'offset') return value - 64;
  return value < 64 ? value : value - 128;
}

/** Fewer than this is a hand that brushed it, or a knob with clicks. */
const FEWEST_STEPS = 24;

/** Finds out about a wheel from the messages of one turn. The values have to be all of one control. */
export function measureTurn(values: readonly number[]): JogFeel | null {
  const moved = values.filter((value) => value !== 64 && value !== 0);
  const near = moved.filter((value) => Math.abs(value - 64) < 32).length;
  const coding = near * 2 > moved.length ? 'offset' : 'wrapped';
  const steps = values.reduce((sum, value) => sum + jogSteps(value, coding), 0);
  return Math.abs(steps) >= FEWEST_STEPS ? { coding, steps } : null;
}

/** The values of the wheel in what came in: the control with the most messages. */
export function wheelIn(seen: readonly MidiMessage[], controlOf: (message: MidiMessage) => string) {
  const wheels = new Map<string, number[]>();
  for (const message of seen) {
    if (message.kind !== 'control') continue;
    const control = controlOf(message);
    wheels.set(control, [...(wheels.get(control) ?? []), message.value]);
  }
  const [control, values] = [...wheels].sort(([, a], [, b]) => b.length - a.length)[0] ?? [];
  return control && values ? { control, values } : null;
}

/** A wheel sends nothing when it stands still, so this long without news it does. */
const REST_MS = 120;

/**
 * The hand on a jog wheel. On top of it the record is held and scratches; from the side, in CDJ mode
 * or without a touch plate it is nudged, or moved in fine steps while the deck stands still.
 */
export class JogHand {
  private readonly nudger: Nudger;
  private readonly link: ScratchLink;
  private holding = false;
  private rest: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly deck: number) {
    this.nudger = new Nudger(deck, `${CONTROLLER}jog${String(deck)}`);
    this.link = new ScratchLink(
      {
        grab: () => engine.scratchGrab(deck),
        move: (seconds) => engine.scratchMove(deck, seconds),
        release: () => engine.scratchRelease(deck),
      },
      (error) => {
        toast.error('Scratch command failed', { description: errorMessage(error) });
      },
    );
  }

  touch(down: boolean): void {
    if (down === this.holding) return;
    const loaded = (deckSnapshot(this.deck)?.trackId ?? 0) !== 0;
    if (down && (!loaded || platterMode(this.deck) === 'cdj')) return;
    this.stopNudge();
    this.holding = down;
    if (down) this.link.grab();
    else this.link.release();
  }

  turn(seconds: number): void {
    if (this.holding) {
      this.link.move(seconds);
      return;
    }
    if (this.rest === undefined) this.nudger.start();
    clearTimeout(this.rest);
    this.rest = setTimeout(() => {
      this.stopNudge();
    }, REST_MS);
    this.nudger.move(seconds);
  }

  letGo(): void {
    this.stopNudge();
    this.touch(false);
  }

  private stopNudge(): void {
    clearTimeout(this.rest);
    this.rest = undefined;
    this.nudger.end();
  }
}
