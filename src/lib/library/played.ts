import type { MixerSnapshot } from '@/lib/engine/types';
import { sideEnd } from '@/lib/performance/crossfader';

/** How long a track has to be heard to count as played. Half of it is enough for a short one. */
const HEARD_S = 30;

export function heardEnough(seconds: number, length: number | null): boolean {
  return seconds >= Math.min(HEARD_S, (length ?? Infinity) / 2);
}

/** Whether a deck comes out of the speakers, as far as the faders go. Headphones do not count. */
export function isAudible(mixer: MixerSnapshot | null, deck: number): boolean {
  const channel = mixer?.channels[deck];
  if (!mixer || !channel) return false;
  const end = sideEnd(channel.side);
  return channel.fader > 0 && (end === null || mixer.crossfader !== -end);
}

/** A track played this recently was most likely played tonight. */
export const TONIGHT_S = 8 * 3600;
