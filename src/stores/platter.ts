import { toast } from 'sonner';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { engine, errorMessage } from '@/lib/engine/client';
import { latestSender } from '@/lib/engine/latest';
import { DEFAULT_FEEL, type KeyStroke, type StrokeFeel } from '@/lib/performance/scratch';

/** Vinyl: the record scratches and the rim nudges. CDJ: all of the platter nudges. */
export type PlatterMode = 'vinyl' | 'cdj';

interface PlatterSettings extends StrokeFeel, KeyStroke {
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
  strokeLength: 0.25,
  strokeSpeed: 3,
  startSeconds: 0,
  brakeSeconds: 0.9,
};

/**
 * Settings saved by 1.1.0 or before. Up and down was the only direction unless it was changed, so it
 * gives way to the new one; a chosen left and right stays. The speed of the keys meant something else.
 */
function readOld(saved: unknown): unknown {
  if (typeof saved !== 'object' || saved === null) return saved;
  const kept = Object.entries(saved).filter(
    ([name, value]) => name !== 'keySpeed' && !(name === 'axis' && value === 'vertical'),
  );
  return Object.fromEntries(kept);
}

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
    {
      name: 'platter',
      version: 1,
      migrate: (saved, version) => (version < 1 ? readOld(saved) : saved) as PlatterState,
    },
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
