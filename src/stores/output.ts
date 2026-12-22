import { engine } from '@/lib/engine/client';
import type { OutputConfig } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';
import { useTracksStore } from '@/stores/tracks';

/**
 * Restarts audio with new settings and takes over what the engine reports back. Returns why the
 * settings were refused, or null when they are in use.
 */
export async function applyOutput(config: OutputConfig): Promise<string | null> {
  const change = await engine.setOutput(config);
  useEngineStore.getState().setOutput(change.output);
  useTracksStore.getState().adopt(change.tracks);
  return change.refusal ?? change.output.error;
}
