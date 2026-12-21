import { describe, expect, it } from 'vitest';
import { isTextEntry, resolveKey } from './keymap';

describe('resolveKey', () => {
  it('maps the left-hand live keys by physical position', () => {
    expect(resolveKey('KeyD', false)).toEqual({ type: 'cut' });
    expect(resolveKey('KeyF', true)).toEqual({ type: 'cut' });
    expect(resolveKey('KeyG', false)).toEqual({ type: 'toggleFaderMode' });
    expect(resolveKey('KeyZ', false)).toEqual({ type: 'glide', direction: -1 });
    expect(resolveKey('KeyX', false)).toEqual({ type: 'glide', direction: 1 });
    expect(resolveKey('KeyC', false)).toEqual({ type: 'centre' });
    expect(resolveKey('Backquote', false)).toEqual({ type: 'swapFocus' });
    expect(resolveKey('Escape', false)).toEqual({ type: 'releaseAll' });
  });

  it('uses Shift to target the other deck', () => {
    expect(resolveKey('Space', false)).toEqual({ type: 'playPause', otherDeck: false });
    expect(resolveKey('Space', true)).toEqual({ type: 'playPause', otherDeck: true });
  });

  it('ignores keys that have no action yet', () => {
    expect(resolveKey('KeyA', false)).toBeNull();
    expect(resolveKey('Digit1', false)).toBeNull();
  });
});

describe('isTextEntry', () => {
  it('lets text fields keep their keys', () => {
    expect(isTextEntry(document.createElement('textarea'))).toBe(true);
    const text = document.createElement('input');
    expect(isTextEntry(text)).toBe(true);
    const range = document.createElement('input');
    range.type = 'range';
    expect(isTextEntry(range)).toBe(false);
    expect(isTextEntry(document.createElement('button'))).toBe(false);
    expect(isTextEntry(null)).toBe(false);
  });
});
