import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface SnapState {
  /**
   * New cues and loops land on the nearest beat, and a jump to a hot cue keeps the beat. Off, all of
   * them happen exactly where and when they are asked for.
   */
  snap: boolean;
  toggle: () => void;
}

export const useSnapStore = create<SnapState>()(
  persist(
    (set) => ({
      snap: true,
      toggle: () => {
        set((s) => ({ snap: !s.snap }));
      },
    }),
    { name: 'snap-to-beat' },
  ),
);

export function snapping(): boolean {
  return useSnapStore.getState().snap;
}
