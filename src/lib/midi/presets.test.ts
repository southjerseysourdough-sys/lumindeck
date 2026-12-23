import { expect, it } from 'vitest';
import { readMapping, sameTarget } from './mapping';
import { presetFor, PRESETS, type Preset } from './presets';

it.each(PRESETS)('$name has only what the app knows, and nothing twice', ({ mapping }) => {
  expect(readMapping(mapping)).toEqual(mapping);
  const targets = Object.values(mapping);
  for (const target of targets) {
    expect(targets.filter((other) => sameTarget(other, target))).toHaveLength(1);
  }
});

it('offers the one made for a controller, or the general one', () => {
  const made: Preset = { name: 'Made', detail: '', fits: /^Mix ?Pad/i, mapping: {} };
  const all = [made, ...PRESETS];
  expect(presetFor('MIXPAD 2', all)?.name).toBe('Made');
  expect(presetFor('Other', all)?.name).toBe('General MIDI');
});
