import { memo } from 'react';
import { Star } from 'lucide-react';
import { cn } from '@/lib/utils';
import { rateTrack } from '@/stores/library';

/** The rating of a track. A click on a star gives that many; on the last one it takes them away. */
export const Stars = memo(function Stars({ path, stars }: { path: string; stars: number }) {
  return (
    <span
      role="img"
      aria-label={stars === 0 ? 'Not rated' : `${String(stars)} of 5 stars`}
      title="Click to rate. In the list, Alt and 0 to 5 rate the selected track."
      className="group/stars flex"
      onDoubleClick={(event) => {
        // Two quick clicks here are not meant to load the track.
        event.stopPropagation();
      }}
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <span
          key={n}
          data-star={n}
          onClick={() => {
            void rateTrack(path, n === stars ? 0 : n);
          }}
          className="flex h-8 w-3.5 items-center justify-center"
        >
          <Star
            aria-hidden
            className={cn(
              'size-3',
              n <= stars
                ? 'fill-lumen text-lumen'
                : 'text-transparent group-hover/row:text-fg-subtle hover:text-lumen!',
            )}
          />
        </span>
      ))}
    </span>
  );
});
