import { describe, expect, it } from 'vitest';
import { formatChannels, formatRate, formatTime } from './format';

describe('formatTime', () => {
  it('formats minutes, seconds and tenths', () => {
    expect(formatTime(0)).toBe('0:00.0');
    expect(formatTime(5.06)).toBe('0:05.0');
    expect(formatTime(65.47)).toBe('1:05.4');
    expect(formatTime(599.99)).toBe('9:59.9');
  });

  it('adds hours past sixty minutes', () => {
    expect(formatTime(3725.5)).toBe('1:02:05.5');
  });

  it('treats negative and invalid input as zero', () => {
    expect(formatTime(-3)).toBe('0:00.0');
    expect(formatTime(Number.NaN)).toBe('0:00.0');
  });
});

describe('formatRate and formatChannels', () => {
  it('formats sample rates', () => {
    expect(formatRate(48_000)).toBe('48 kHz');
    expect(formatRate(44_100)).toBe('44.1 kHz');
  });

  it('names channel layouts', () => {
    expect(formatChannels(1)).toBe('Mono');
    expect(formatChannels(2)).toBe('Stereo');
    expect(formatChannels(6)).toBe('6 ch');
  });
});
