import { afterEach, beforeEach, expect, it } from 'vitest';
import { keepBrowserOut } from './browser';

let stop: () => void;
beforeEach(() => {
  stop = keepBrowserOut();
});
afterEach(() => {
  stop();
  document.body.replaceChildren();
});

const stopped = (event: Event, target: EventTarget = document.body) => !target.dispatchEvent(event);
const key = (init: KeyboardEventInit) =>
  new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
const menu = () => new MouseEvent('contextmenu', { bubbles: true, cancelable: true });

it('stops keys that would reload or leave the page, and no others', () => {
  expect(stopped(key({ key: 'F5' }))).toBe(true);
  expect(stopped(key({ key: 'R', ctrlKey: true, shiftKey: true }))).toBe(true);
  expect(stopped(key({ key: 'ArrowLeft', altKey: true }))).toBe(true);
  expect(stopped(key({ key: 'r' }))).toBe(false);
  expect(stopped(key({ key: 'ArrowLeft' }))).toBe(false);
  expect(stopped(key({ key: 'c', ctrlKey: true }))).toBe(false);
  expect(stopped(key({ key: 'F4', altKey: true }))).toBe(false);
});

it('has a menu only where something can be typed', () => {
  const input = document.body.appendChild(document.createElement('input'));
  expect(stopped(menu())).toBe(true);
  expect(stopped(menu(), input)).toBe(false);
});
