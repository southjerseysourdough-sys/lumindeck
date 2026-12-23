import { create } from 'zustand';

export type SettingsPage = 'sound' | 'platters' | 'keys' | 'midi' | 'folders' | 'display';

interface SettingsState {
  open: boolean;
  /** The page on show, or the one that was last. */
  page: SettingsPage;
  /** Opens the settings, by default on the page that was last on show. */
  show: (page?: SettingsPage) => void;
  close: () => void;
}

export const useSettingsStore = create<SettingsState>()((set) => ({
  open: false,
  page: 'sound',
  show: (page) => {
    set((s) => ({ open: true, page: page ?? s.page }));
  },
  close: () => {
    set({ open: false });
  },
}));
