import type { CommandId } from '@/lib/performance/keymap';
import type { Mapping, Target } from './mapping';

/** A mapping that comes with the app. */
export interface Preset {
  name: string;
  /** What to set on the controller, or what is where. */
  detail: string;
  /** The names Windows has for the controllers it is made for. Without one it is for any. */
  fits?: RegExp;
  mapping: Mapping;
}

/** Pads start here on nearly every pad controller. */
const FIRST_PAD = 36;
/** From the bottom left: two rows of hot cues, then the transport and the loops. */
const PADS: CommandId[] = [
  'hotCue1',
  'hotCue2',
  'hotCue3',
  'hotCue4',
  'hotCue5',
  'hotCue6',
  'hotCue7',
  'hotCue8',
  'play',
  'cue',
  'sync',
  'loop',
  'loopHalf',
  'loopDouble',
  'roll',
  'reloop',
];

/** Numbers that have a meaning in the MIDI standard, one channel for each deck. */
function general(): Mapping {
  const entries: [string, Target][] = [['control:1:8', { type: 'level', id: 'crossfader' }]];
  for (const deck of [0, 1]) {
    const channel = String(deck + 1);
    entries.push(
      [`control:${channel}:7`, { type: 'level', id: 'fader', deck }],
      [`control:${channel}:11`, { type: 'level', id: 'trim', deck }],
      [`control:${channel}:74`, { type: 'level', id: 'filter', deck }],
      [`bend:${channel}`, { type: 'level', id: 'pitch', deck }],
      ...PADS.map((id, i): [string, Target] => [
        `note:${channel}:${String(FIRST_PAD + i)}`,
        { type: 'command', id, deck },
      ]),
    );
  }
  return Object.fromEntries(entries);
}

/** Mappings for one kind of controller go in front, so that they are offered before the general one. */
export const PRESETS: Preset[] = [
  {
    name: 'General MIDI',
    detail:
      'Channel 1 is deck A, channel 2 is deck B. Volume (7), expression (11) and brightness (74) are fader, trim and filter, balance (8) is the crossfader, the bend wheel the pitch. Pads from 36: hot cues, play, cue, sync and loops.',
    mapping: general(),
  },
];

export function presetFor(
  device: string,
  presets: readonly Preset[] = PRESETS,
): Preset | undefined {
  return presets.find(({ fits }) => fits?.test(device) ?? true);
}
