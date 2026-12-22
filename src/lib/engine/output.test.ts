import { describe, expect, it } from 'vitest';
import { bufferChoices, fitToDevice, sameConfig, selectedDevice } from './output';
import type { OutputConfig, OutputDevice } from './types';

const speakers: OutputDevice = {
  id: 'speakers',
  name: 'Speakers',
  isDefault: true,
  exclusive: { sampleRate: 48_000, minBufferMs: 3 },
};
const bluetooth: OutputDevice = {
  id: 'bluetooth',
  name: 'Bluetooth',
  isDefault: false,
  exclusive: null,
};
const devices = [speakers, bluetooth];
const exclusive: OutputConfig = { device: null, mode: 'exclusive', bufferMs: 2 };

describe('output settings', () => {
  it('follows the Windows default until a device is chosen', () => {
    expect(selectedDevice(exclusive, devices)).toBe(speakers);
    expect(selectedDevice({ ...exclusive, device: 'bluetooth' }, devices)).toBe(bluetooth);
    expect(selectedDevice({ ...exclusive, device: 'gone' }, devices)).toBeUndefined();
  });

  it('offers only buffers the device can do', () => {
    expect(bufferChoices(speakers)).toEqual([3, 5, 10, 20]);
    expect(
      bufferChoices({ ...speakers, exclusive: { sampleRate: 48_000, minBufferMs: 30 } }),
    ).toEqual([30]);
  });

  it('moves a draft onto what the device supports', () => {
    expect(fitToDevice(exclusive, devices).bufferMs).toBe(3);
    expect(fitToDevice({ ...exclusive, device: 'bluetooth' }, devices).mode).toBe('shared');
    const missing: OutputConfig = { ...exclusive, device: 'gone' };
    expect(fitToDevice(missing, devices)).toEqual(missing);
  });

  it('ignores the buffer when comparing shared settings', () => {
    expect(sameConfig(exclusive, { ...exclusive, bufferMs: 5 })).toBe(false);
    const shared: OutputConfig = { ...exclusive, mode: 'shared' };
    expect(sameConfig(shared, { ...shared, bufferMs: 5 })).toBe(true);
    expect(sameConfig(shared, exclusive)).toBe(false);
  });
});
