import { Music } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/lib/utils';

/** Where the app answers with the cover of a file. See src-tauri/src/covers.rs. */
const coverUrl = (path: string) => `http://cover.localhost/${encodeURIComponent(path)}`;

/** The picture in a file, or a note if it has none. The title is always next to it, so it is silent. */
export function Cover({ path, className }: { path: string; className?: string }) {
  const [without, setWithout] = useState<string | null>(null);
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden rounded-sm bg-surface-3 text-fg-subtle',
        className,
      )}
    >
      {without === path ? (
        <Music className="size-1/2" />
      ) : (
        <img
          key={path}
          src={coverUrl(path)}
          alt=""
          draggable={false}
          decoding="async"
          className="size-full object-cover"
          onError={() => {
            setWithout(path);
          }}
        />
      )}
    </span>
  );
}
