import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { engine, errorMessage } from '@/lib/engine/client';
import { latestSender } from '@/lib/engine/latest';
import type { MixerControl } from '@/lib/engine/types';

/**
 * State for a control that drives the engine. The control moves at once and only the latest value
 * is sent. If the engine refuses a value, the control returns to the last one it accepted.
 */
export function useEngineControl<T>(
  initial: T,
  send: (value: T) => Promise<unknown>,
  failure: string,
) {
  const [value, setValue] = useState(initial);
  const latest = useRef({ send, failure });
  useEffect(() => {
    latest.current = { send, failure };
  });
  const push = useRef<((value: T) => void) | null>(null);

  function change(next: T) {
    setValue(next);
    push.current ??= latestSender(
      initial,
      (value) => latest.current.send(value),
      (accepted, error) => {
        setValue(accepted);
        toast.error(latest.current.failure, { description: errorMessage(error) });
      },
    );
    push.current(next);
  }

  return [value, change] as const;
}

/** An engine control that belongs to the mixer. */
export function useMixerControl<T>(initial: T, command: (value: T) => MixerControl) {
  return useEngineControl(
    initial,
    (value: T) => engine.setMixer(command(value)),
    'Could not update the mixer',
  );
}
