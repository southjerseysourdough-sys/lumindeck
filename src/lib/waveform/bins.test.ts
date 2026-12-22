import { expect, it } from 'vitest';
import { WaveformBins } from './bins';

it('collects replies and knows when the track is done', () => {
  const bins = new WaveformBins();
  bins.append(Uint8Array.of(0, 255, 0, 51));
  expect([bins.count, bins.complete]).toEqual([1, false]);
  bins.append(Uint8Array.of(1, 0, 102, 0));
  expect([bins.count, bins.complete]).toEqual([2, true]);
  expect(bins.level(0, 0, 1)).toBe(1);
  expect(bins.level(2, 0, 1)).toBeCloseTo(0.2);
  expect(bins.level(1, 1, 2)).toBeCloseTo(0.4);
});

it('keeps everything when a long track outgrows the first allocation', () => {
  const bins = new WaveformBins();
  const minute = new Uint8Array(1 + 200 * 60 * 3).fill(255);
  minute[0] = 0;
  bins.append(minute);
  bins.append(minute);
  bins.append(minute);
  expect(bins.count).toBe(36_000);
  expect(bins.level(0, 0, 1)).toBe(1);
  expect(bins.level(2, 35_999, 36_000)).toBe(1);
});

it('never loses a click between pixels, blends close up, and is silent outside', () => {
  const bins = new WaveformBins();
  const reply = new Uint8Array(1 + 100 * 3);
  reply[1 + 50 * 3] = 255;
  bins.append(reply);
  expect(bins.level(0, 40.3, 60.7)).toBe(1);
  expect(bins.level(0, 49.5, 49.6)).toBeCloseTo(0.5);
  expect(bins.level(0, 50.75, 50.8)).toBeCloseTo(0.25);
  expect(bins.level(0, -20, -10)).toBe(0);
  expect(bins.level(0, 100, 120)).toBe(0);
});
