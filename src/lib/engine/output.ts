import type { OutputConfig, OutputDevice } from './types';

/** Exclusive-mode buffers offered, in milliseconds. */
export const BUFFER_CHOICES_MS = [2, 3, 5, 10, 20] as const;

/** The device a config points at: its own, or the Windows default. */
export function selectedDevice(
  config: OutputConfig,
  devices: readonly OutputDevice[],
): OutputDevice | undefined {
  return devices.find((d) => (config.device === null ? d.isDefault : d.id === config.device));
}

/** The buffers a device can do. Always leaves the largest, so there is something to pick. */
export function bufferChoices(device: OutputDevice | undefined): number[] {
  const min = device?.exclusive?.minBufferMs ?? 0;
  const choices = BUFFER_CHOICES_MS.filter((ms) => ms >= min);
  return choices.length > 0 ? choices : [min];
}

/** Moves a draft onto settings its device supports: a mode it has and a buffer it can do. */
export function fitToDevice(config: OutputConfig, devices: readonly OutputDevice[]): OutputConfig {
  const device = selectedDevice(config, devices);
  if (!device) return config;
  const choices = bufferChoices(device);
  return {
    ...config,
    mode: device.exclusive ? config.mode : 'shared',
    bufferMs: choices.find((ms) => ms >= config.bufferMs) ?? choices.at(-1) ?? config.bufferMs,
  };
}

export function sameConfig(a: OutputConfig, b: OutputConfig): boolean {
  if (a.device !== b.device || a.mode !== b.mode) return false;
  // Windows sets the buffer in shared mode, so ours makes no difference there.
  return a.mode === 'shared' || a.bufferMs === b.bufferMs;
}
