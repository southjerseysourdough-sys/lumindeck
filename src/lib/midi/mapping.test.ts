import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MidiMessage } from '@/lib/engine/types';
import { toShare, toValue } from './levels';
import {
  assign,
  chooseControl,
  createPlayer,
  readMapping,
  shareOf,
  type Effects,
  type Mapping,
} from './mapping';

const cc = (number: number, value: number): MidiMessage => ({
  device: 'Pad',
  channel: 1,
  kind: 'control',
  number,
  value,
});
const note = (number: number, value: number): MidiMessage => ({
  ...cc(number, value),
  kind: 'note',
});

it('keeps the middle and both ends of a knob', () => {
  for (const bits of [7, 14] as const) {
    const top = 2 ** bits - 1;
    expect([0, 2 ** (bits - 1), top].map((value) => shareOf(value, bits))).toEqual([0, 0.5, 1]);
  }
  expect([0, 0.5, 1].map((share) => toValue(share, -26, 0, 6))).toEqual([-26, 0, 6]);
  expect([-26, 0, 6].map((db) => toShare(db, -26, 0, 6))).toEqual([0, 0.5, 1]);
});

describe('learning', () => {
  it('takes what was moved, and only what suits', () => {
    expect(chooseControl([note(36, 0), note(36, 99)], 'command')?.control).toBe('note:1:36');
    expect(chooseControl([cc(7, 64)], 'command')).toBeNull();
    expect(chooseControl([cc(7, 127)], 'command')?.control).toBe('control:1:7');
    expect(chooseControl([note(36, 99)], 'level')).toBeNull();
    // A hand that brushed another knob on the way.
    expect(chooseControl([cc(9, 3), cc(7, 1), cc(7, 2)], 'level')?.control).toBe('control:1:7');
  });

  it('finds the fine half of a control, whichever comes first', () => {
    const fine = { control: 'control:1:7', fine: true };
    expect(chooseControl([cc(7, 1), cc(39, 5), cc(7, 1)], 'level')).toEqual(fine);
    expect(chooseControl([cc(39, 5), cc(7, 1), cc(39, 9)], 'level')).toEqual(fine);
    expect(chooseControl([cc(39, 5)], 'level')).toEqual({ control: 'control:1:39', fine: false });
  });

  it('gives a control one target, and a target one control', () => {
    const first = assign({}, 'control:1:7', { type: 'level', id: 'fader', deck: 0 });
    const moved = assign(first, 'control:1:8', { type: 'level', id: 'fader', deck: 0 });
    expect(Object.keys(moved)).toEqual(['control:1:8']);
    const both = assign(moved, 'control:1:9', { type: 'level', id: 'fader', deck: 1 });
    expect(Object.keys(both)).toHaveLength(2);
  });
});

it('leaves out saved targets it does not know', () => {
  const good = { type: 'level', id: 'fader', deck: 1, fine: true };
  const saved = {
    a: good,
    b: { type: 'level', id: 'gone', deck: 0 },
    c: { type: 'command', id: 'play' },
    d: { type: 'command', id: 'play', deck: 7 },
    e: { type: 'level', id: 'master', deck: 0 },
    f: null,
    g: { type: 'jog', id: 'turn', deck: 0 },
    h: { type: 'jog', id: 'turn', deck: 0, feel: { coding: 'offset', steps: 0 } },
  };
  expect(readMapping(saved)).toEqual({ a: good });
  expect(readMapping('nonsense')).toEqual({});
});

describe('playing', () => {
  let value = 0.8;
  const set = vi.fn<Effects['set']>((_id, _deck, share) => {
    value = share;
  });
  const press = vi.fn<Effects['press']>();
  const release = vi.fn<Effects['release']>();
  const start = () =>
    createPlayer({ press, release, get: () => value, set, turn: vi.fn(), touch: vi.fn() });
  const fader: Mapping = { 'control:1:7': { type: 'level', id: 'fader', deck: 1 } };

  beforeEach(() => {
    value = 0.8;
    vi.clearAllMocks();
  });

  it('waits until a fader reaches the value on the screen', () => {
    const { play } = start();
    for (const at of [0, 30, 60, 90]) play(cc(7, at), fader);
    expect(set).not.toHaveBeenCalled();
    // Past it in one step, as with a quick move.
    play(cc(7, 120), fader);
    expect(set).toHaveBeenCalledWith('fader', 1, shareOf(120, 7));
    play(cc(7, 0), fader);
    expect(value).toBe(0);
    // Moved with the mouse: the fader has to come and get it again.
    value = 0.5;
    play(cc(7, 5), fader);
    expect(value).toBe(0.5);
    play(cc(7, 64), fader);
    play(cc(7, 20), fader);
    expect(value).toBe(shareOf(20, 7));
  });

  it('puts the two halves of a fine fader together', () => {
    const { play } = start();
    const mapping: Mapping = {
      'control:1:7': { type: 'level', id: 'pitch', deck: 0, fine: true, inverted: true },
    };
    value = 0.5;
    play(cc(7, 64), mapping);
    expect(set).not.toHaveBeenCalled();
    play(cc(39, 0), mapping);
    expect(value).toBe(0.5);
    play(cc(7, 127), mapping);
    play(cc(39, 127), mapping);
    expect(value).toBe(0);
  });

  it('presses once and lets go once, for notes and for buttons that send a control', () => {
    const { play } = start();
    const mapping: Mapping = {
      'note:1:36': { type: 'command', id: 'cue', deck: 1 },
      'control:1:20': { type: 'command', id: 'snap' },
    };
    for (const v of [100, 90, 0, 0]) play(note(36, v), mapping);
    for (const v of [127, 127, 0]) play(cc(20, v), mapping);
    expect(press.mock.calls).toEqual([
      ['cue', 1, 'midi:Pad:note:1:36'],
      ['snap', undefined, 'midi:Pad:control:1:20'],
    ]);
    expect(release).toHaveBeenCalledTimes(2);
  });
});
