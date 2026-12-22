import type { OutputState } from '@/lib/engine/types';

/** A healthy shared output on the Windows default device. */
export const outputState: OutputState = {
  config: { device: null, mode: 'shared', bufferMs: 5 },
  info: {
    host: 'WASAPI',
    device: 'Speakers',
    mode: 'shared',
    sampleRate: 48_000,
    channels: 2,
    sampleFormat: 'f32',
    requestedBufferFrames: null,
  },
  error: null,
  notice: null,
};
