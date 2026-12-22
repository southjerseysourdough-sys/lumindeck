import { Music } from 'lucide-react';
import { useTrackDragStore } from '@/stores/track-drag';

/** The track under the mouse while it is dragged. */
export function DragGhost() {
  const drag = useTrackDragStore((s) => s.drag);
  if (!drag) return null;
  return (
    <div
      aria-hidden
      style={{ transform: `translate(${String(drag.x + 12)}px, ${String(drag.y + 12)}px)` }}
      className="pointer-events-none fixed top-0 left-0 z-50 flex max-w-72 items-center gap-2 rounded-md border border-lumen/60 bg-surface-3 px-3 py-1.5 text-sm text-fg shadow-xl"
    >
      <Music className="size-4 shrink-0 text-lumen" />
      <span className="truncate">{drag.title}</span>
    </div>
  );
}
