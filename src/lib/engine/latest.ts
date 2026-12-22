/**
 * Sends values to the engine one at a time. While a send is in flight newer values replace each
 * other, so a fast drag never floods IPC and the last value always arrives. `onRefused` gets the
 * last accepted value, unless a newer one is already on its way.
 */
export function latestSender<T>(
  initial: T,
  send: (value: T) => Promise<unknown>,
  onRefused: (accepted: T, error: unknown) => void,
): (value: T) => void {
  let accepted = initial;
  let pending: { value: T } | null = null;
  let busy = false;

  const takePending = () => {
    const taken = pending;
    pending = null;
    return taken;
  };

  const drain = async () => {
    for (let next = takePending(); next; next = takePending()) {
      if (Object.is(next.value, accepted)) continue;
      try {
        await send(next.value);
        accepted = next.value;
      } catch (error) {
        if (!hasPending()) onRefused(accepted, error);
      }
    }
    busy = false;
  };
  const hasPending = () => pending !== null;

  return (value) => {
    pending = { value };
    if (busy) return;
    busy = true;
    void drain();
  };
}
