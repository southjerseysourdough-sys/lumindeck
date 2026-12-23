import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { useLibraryStore } from './library';

interface WelcomeState {
  /** It was read or closed once, and does not come by itself again. */
  seen: boolean;
  open: boolean;
  show: () => void;
  close: () => void;
}

export const useWelcomeStore = create<WelcomeState>()(
  persist(
    (set) => ({
      seen: false,
      open: false,
      show: () => {
        set({ open: true });
      },
      close: () => {
        set({ open: false, seen: true });
      },
    }),
    { name: 'welcome', partialize: ({ seen }) => ({ seen }) },
  ),
);

/**
 * Welcomes someone who is new here: nobody closed it before, and there is no music yet. Whoever has a
 * library knows the way. Returns a stop function.
 */
export function startWelcome(): () => void {
  let stop: () => void = () => undefined;
  const look = ({ tracks, folders }: ReturnType<typeof useLibraryStore.getState>) => {
    if (tracks === null) return;
    stop();
    if (folders.length === 0 && !useWelcomeStore.getState().seen) useWelcomeStore.getState().show();
  };
  stop = useLibraryStore.subscribe(look);
  look(useLibraryStore.getState());
  return () => {
    stop();
  };
}
