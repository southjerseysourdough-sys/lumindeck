import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { errorMessage } from '@/lib/engine/client';

/**
 * State for a control that drives the engine. The control moves at once; while a send is in
 * flight, newer values replace each other so only the latest goes next. If the engine refuses a
 * value, the control returns to the last one it accepted.
 */
export function useEngineControl<T>(
  initial: T,
  send: (value: T) => Promise<unknown>,
  failure: string,
) {
  const [value, setValue] = useState(initial);
  const sendState = useRef({
    accepted: initial,
    pending: null as { value: T } | null,
    busy: false,
  });

  function change(next: T) {
    setValue(next);
    const queue = sendState.current;
    queue.pending = { value: next };
    if (queue.busy) return;
    queue.busy = true;
    const takePending = () => {
      const pending = queue.pending;
      queue.pending = null;
      return pending;
    };
    void (async () => {
      for (let pending = takePending(); pending; pending = takePending()) {
        const latest = pending.value;
        if (Object.is(latest, queue.accepted)) continue;
        try {
          await send(latest);
          queue.accepted = latest;
        } catch (error) {
          if (!queue.pending) {
            setValue(queue.accepted);
            toast.error(failure, { description: errorMessage(error) });
          }
        }
      }
      queue.busy = false;
    })();
  }

  return [value, change] as const;
}
