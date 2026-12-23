import { describe, expect, it, vi } from 'vitest';
import { isTextEntry, HELD_ACTIONS, resolveKey, shiftHeld } from './keymap';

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

  it('maps kills and filter sweeps, with Shift for the other deck', () => {
    expect(resolveKey('KeyH', false)).toEqual({ type: 'kill', band: 'low', otherDeck: false });
    expect(resolveKey('KeyJ', true)).toEqual({ type: 'kill', band: 'mid', otherDeck: true });
    expect(resolveKey('KeyK', false)).toEqual({ type: 'kill', band: 'high', otherDeck: false });
    expect(resolveKey('KeyN', false)).toEqual({ type: 'sweep', direction: -1, otherDeck: false });
    expect(resolveKey('KeyM', true)).toEqual({ type: 'sweep', direction: 1, otherDeck: true });
  });

  it('puts the effect units next to the filter keys', () => {
    expect(resolveKey('Comma', false)).toEqual({ type: 'fx', unit: 0 });
    expect(resolveKey('Period', true)).toEqual({ type: 'fx', unit: 1 });
  });

  it('ignores keys that have no action yet', () => {
    expect(resolveKey('KeyU', false)).toBeNull();
    expect(resolveKey('Digit9', false)).toBeNull();
  });

  it('scratches with the arrows and those of the number pad: right and up are ahead', () => {
    for (const code of ['ArrowRight', 'ArrowUp', 'Numpad6', 'Numpad8']) {
      expect(resolveKey(code, false)).toEqual({ type: 'scratch', direction: 1, otherDeck: false });
    }
    for (const code of ['ArrowLeft', 'ArrowDown', 'Numpad4', 'Numpad2']) {
      expect(resolveKey(code, true)).toEqual({ type: 'scratch', direction: -1, otherDeck: true });
    }
    expect(HELD_ACTIONS.has('scratch')).toBe(true);
  });

  it('knows that Shift is held on the number pad, where Windows hides it', () => {
    const pad = (key: string, numLock: boolean, shiftKey = false) => {
      const event = new KeyboardEvent('keydown', { code: 'Numpad6', key, shiftKey });
      vi.spyOn(event, 'getModifierState').mockReturnValue(numLock);
      return shiftHeld(event);
    };
    expect(pad('6', true)).toBe(false);
    expect(pad('ArrowRight', true)).toBe(true);
    expect(pad('ArrowRight', false)).toBe(false);
    expect(pad('6', false, true)).toBe(true);
  });

  it('puts loops on the row above the live keys', () => {
    expect(resolveKey('KeyP', false)).toEqual({ type: 'snap' });
    expect(resolveKey('KeyY', false)).toEqual({ type: 'reverse', otherDeck: false });
    expect(resolveKey('KeyB', true)).toEqual({ type: 'brake', otherDeck: true });
    expect(resolveKey('KeyV', false)).toEqual({ type: 'spinback', otherDeck: false });
    expect(resolveKey('KeyS', true)).toEqual({ type: 'sync', otherDeck: true });
    expect(resolveKey('KeyQ', false)).toEqual({ type: 'loop', otherDeck: false });
    expect(resolveKey('KeyW', true)).toEqual({ type: 'loopSize', direction: -1, otherDeck: true });
    expect(resolveKey('KeyT', false)).toEqual({ type: 'roll', otherDeck: false });
    expect(resolveKey('Quote', false)).toEqual({
      type: 'jump',
      direction: 1,
      otherDeck: false,
    });
    expect(HELD_ACTIONS.has('roll')).toBe(true);
  });

  it('gives the number row to the hot cues', () => {
    expect(resolveKey('Digit1', false)).toEqual({ type: 'hotCue', slot: 0, otherDeck: false });
    expect(resolveKey('Digit8', true)).toEqual({ type: 'hotCue', slot: 7, otherDeck: true });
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
