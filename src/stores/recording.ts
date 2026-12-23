import { listen } from '@tauri-apps/api/event';
import { toast } from 'sonner';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { engine, errorMessage } from '@/lib/engine/client';
import type { Recorded, RecordingFormat } from '@/lib/engine/types';
import { formatLength } from '@/lib/format';
import { useEngineStore } from '@/stores/engine';

interface RecordingState {
  /** Set from a click until the recording has started or ended. */
  busy: boolean;
  /** What the next recording is saved as. */
  format: RecordingFormat;
  setFormat: (format: RecordingFormat) => void;
}

export const useRecordingStore = create<RecordingState>()(
  persist(
    (set) => ({
      busy: false,
      format: 'wav',
      setFormat: (format) => {
        set({ format });
      },
    }),
    { name: 'recording', partialize: ({ format }) => ({ format }) },
  ),
);

/** Named after the moment, so that they sort by it. Windows allows no colon in a name. */
function nameNow(): string {
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, '0');
  const date = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join('-');
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map(two).join('.');
  return `${useEngineStore.getState().appInfo?.name ?? 'Mix'} ${date} ${time}`;
}

/** Starts recording the master, or ends it. How it went is told by {@link startRecordingNews}. */
export async function toggleRecording(): Promise<void> {
  if (useRecordingStore.getState().busy) return;
  const recording = useEngineStore.getState().recording !== null;
  useRecordingStore.setState({ busy: true });
  try {
    if (recording) await engine.stopRecording();
    else await engine.startRecording(nameNow(), useRecordingStore.getState().format);
  } catch (error) {
    toast.error(recording ? 'Could not end the recording' : 'Could not start the recording', {
      description: errorMessage(error),
    });
  } finally {
    useRecordingStore.setState({ busy: false });
  }
}

function tell({ path, files, seconds, missed, error }: Recorded): void {
  const name = path.split('\\').pop() ?? path;
  const what = [
    error,
    `${formatLength(seconds)}, ${name}`,
    files > 1 && `It is in ${String(files)} files, as one cannot be that long.`,
    missed > 0 && `${missed.toFixed(1)} seconds are missing: the disk was too slow.`,
  ];
  const options = {
    description: what.filter(Boolean).join('. '),
    duration: 12_000,
    action: {
      label: 'Show in folder',
      onClick: () => {
        engine.showRecording(path).catch((e: unknown) => {
          toast.error('Could not show the recording', { description: errorMessage(e) });
        });
      },
    },
  };
  if (error !== null) {
    // The mix goes on, so this has to be seen whenever the DJ looks up.
    toast.error('The recording has stopped', { ...options, duration: Infinity, closeButton: true });
  } else if (missed > 0) toast.warning('Recording saved with gaps', options);
  else toast.success('Recording saved', options);
}

/** Tells about every recording that ends, also one that ends by itself. Returns a stop function. */
export function startRecordingNews(): () => void {
  const unlisten = listen<Recorded>('recording-ended', ({ payload }) => {
    tell(payload);
  });
  return () => {
    void unlisten.then((stop) => {
      stop();
    });
  };
}
