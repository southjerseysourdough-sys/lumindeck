import { toast } from 'sonner';
import { engine, errorMessage } from '@/lib/engine/client';
import type { MixerControl } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';

export function changeFx(control: MixerControl): void {
  engine.setMixer(control).catch((error: unknown) => {
    toast.error('Could not change the effect', { description: errorMessage(error) });
  });
}

/** Turns an effect unit on or off. */
export function toggleFx(unit: number): void {
  const fx = useEngineStore.getState().mixer?.fx[unit];
  if (fx) changeFx({ type: 'fxOn', unit, on: !fx.on });
}
