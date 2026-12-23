import { toast } from 'sonner';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { engine, errorMessage } from '@/lib/engine/client';
import { latestSender } from '@/lib/engine/latest';
import { DEFAULT_FEEL, type StrokeFeel } from '@/lib/performance/scratch';

/** Vinyl: the record scratches and the rim nudges. CDJ: all of the platter nudges. */
export type PlatterMode = 'vinyl' | 'cdj';

interface PlatterSettings extends StrokeFeel {
  /** How fast the scratch keys move the record. 1 is as fast as it plays. */
  keySpeed: number;
  /** Seconds from a standstill to full speed on play, and from full speed to a stop. */
  startSeconds: number;
  brakeSeconds: number;
}

interface PlatterState extends PlatterSettings {
  /** Vinyl where missing. */
  modes: Record<number, PlatterMode | undefined>;
  toggleMode: (deck: number) => void;
  change: (settings: Partial<PlatterSettings>) => void;
  reset: () => void;
}

export const DEFAULT_PLATTER: PlatterSettings = {
  ...DEFAULT_FEEL,
  keySpeed: 1.5,
  startSeconds: 0,
  brakeSeconds: 0.9,
};

export const usePlatterStore = create<PlatterState>()(
  persist(
    (set) => ({
      ...DEFAULT_PLATTER,
      modes: {},
      toggleMode: (deck) => {
        set((s) => ({
          modes: { ...s.modes, [deck]: s.modes[deck] === 'cdj' ? 'vinyl' : 'cdj' },
        }));
      },
      change: (settings) => {
        set(settings);
      },
      reset: () => {
        set(DEFAULT_PLATTER);
      },
    }),
    { name: 'platter' },
  ),
);

export function platterMode(deck: number): PlatterMode {
  return usePlatterStore.getState().modes[deck] ?? 'vinyl';
}

/** Tells the engine the motor times, now and whenever they change. Returns a stop function. */
export function startMotorSync(): () => void {
  const send = latestSender<string | null>(
    null,
    () => {
      const { startSeconds, brakeSeconds } = usePlatterStore.getState();
      return engine.setMotor(startSeconds, brakeSeconds);
    },
    (_, error) => {
      toast.error('Could not set the motor times', { description: errorMessage(error) });
    },
  );
  const update = () => {
    const { startSeconds, brakeSeconds } = usePlatterStore.getState();
    send(`${String(startSeconds)} ${String(brakeSeconds)}`);
  };
  update();
  return usePlatterStore.subscribe(update);
}
