import { memo, useMemo, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { LibraryTrack } from '@/lib/engine/types';
import { countFilters, namesOf, WHEEL, type NameCount } from '@/lib/library/filter';
import { wheelPlace } from '@/lib/library/view';
import { formatKey } from '@/lib/performance/key';
import { cn } from '@/lib/utils';
import { useLibraryStore } from '@/stores/library';
import { useNotationStore } from '@/stores/waveforms';

const FIELD = 'h-9 rounded-md border bg-bg px-2 text-sm outline-none focus-visible:border-lumen/60';
const look = (on: boolean) => (on ? 'border-lumen/60 text-fg' : 'border-line text-fg-muted');

interface PickProps {
  label: string;
  value: string | null;
  onPick: (value: string | null) => void;
  className?: string;
  children: ReactNode;
}

/** The system's own list, which stays quick with thousands of artists. */
function Pick({ label, value, onPick, className, children }: PickProps) {
  return (
    <select
      aria-label={label}
      value={value ?? ''}
      onChange={(event) => {
        onPick(event.target.value || null);
      }}
      className={cn(FIELD, look(value !== null), className)}
    >
      {children}
    </select>
  );
}

function PickName({
  by,
  names,
  ...props
}: Omit<PickProps, 'label' | 'children'> & { by: string; names: NameCount[] }) {
  const gone = props.value !== null && !names.some(({ name }) => name === props.value);
  return (
    <Pick label={by} {...props}>
      <option value="">Any {by.toLowerCase()}</option>
      {gone && <option value={props.value ?? ''}>{props.value}</option>}
      {names.map(({ name, count }) => (
        <option key={name} value={name}>
          {name} ({count})
        </option>
      ))}
    </Pick>
  );
}

function Bpm({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  value: number | null;
  onChange: (value: number | null) => void;
}) {
  return (
    <input
      type="number"
      aria-label={label}
      placeholder={hint}
      min={0}
      max={999}
      step="any"
      value={value ?? ''}
      onChange={(event) => {
        const typed = event.target.valueAsNumber;
        onChange(Number.isNaN(typed) ? null : typed);
      }}
      className={cn(
        FIELD,
        look(value !== null),
        'w-16 [appearance:textfield] text-center tabular-nums placeholder:text-fg-subtle [&::-webkit-inner-spin-button]:appearance-none',
      )}
    />
  );
}

const ADDED = [
  [1, 'Added today'],
  [7, 'Added in the last 7 days'],
  [30, 'Added in the last 30 days'],
  [365, 'Added in the last year'],
] as const;

/**
 * Narrows the list down by what the tracks are. `onDone` takes the focus back, so that the keys play
 * the decks again. Drawn only when it changes itself: a move of the pitch fader changes the panel
 * around it many times a second, and there can be thousands of artists in here.
 */
export const FilterRow = memo(function FilterRow({
  tracks,
  onDone,
}: {
  tracks: readonly LibraryTrack[];
  onDone: () => void;
}) {
  const filters = useLibraryStore((s) => s.filters);
  const setFilters = useLibraryStore((s) => s.setFilters);
  const notation = useNotationStore((s) => s.notation);
  const artists = useMemo(() => namesOf(tracks, 'artist'), [tracks]);
  const genres = useMemo(() => namesOf(tracks, 'genre'), [tracks]);
  const { key } = filters;
  return (
    <div
      role="group"
      aria-label="Filters"
      className="flex flex-wrap items-center gap-2 text-sm"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' && event.key !== 'Enter') return;
        if (event.target instanceof HTMLInputElement) onDone();
      }}
    >
      <span className="flex items-center gap-1.5 text-fg-muted">
        BPM
        <Bpm
          label="Lowest BPM"
          hint="from"
          value={filters.bpmFrom}
          onChange={(bpmFrom) => {
            setFilters({ bpmFrom });
          }}
        />
        –
        <Bpm
          label="Highest BPM"
          hint="to"
          value={filters.bpmTo}
          onChange={(bpmTo) => {
            setFilters({ bpmTo });
          }}
        />
      </span>
      <Pick
        label="Key"
        value={key && String(wheelPlace(key))}
        onPick={(place) => {
          setFilters({ key: WHEEL.find((k) => String(wheelPlace(k)) === place) ?? null });
          onDone();
        }}
      >
        <option value="">Any key</option>
        {WHEEL.map((k) => (
          <option key={wheelPlace(k)} value={wheelPlace(k)}>
            {formatKey(k, notation)}
          </option>
        ))}
      </Pick>
      <PickName
        by="Genre"
        names={genres}
        value={filters.genre}
        className="w-44"
        onPick={(genre) => {
          setFilters({ genre });
          onDone();
        }}
      />
      <PickName
        by="Artist"
        names={artists}
        value={filters.artist}
        className="w-52"
        onPick={(artist) => {
          setFilters({ artist });
          onDone();
        }}
      />
      <Pick
        label="Date added"
        value={filters.days === null ? null : String(filters.days)}
        onPick={(days) => {
          setFilters({ days: days === null ? null : Number(days) });
          onDone();
        }}
      >
        <option value="">Added any time</option>
        {ADDED.map(([days, title]) => (
          <option key={days} value={days}>
            {title}
          </option>
        ))}
      </Pick>
      <Pick
        label="Rating"
        value={filters.stars === null ? null : String(filters.stars)}
        onPick={(stars) => {
          setFilters({ stars: stars === null ? null : Number(stars) });
          onDone();
        }}
      >
        <option value="">Any rating</option>
        {[1, 2, 3, 4, 5].map((stars) => (
          <option key={stars} value={stars}>
            {'★'.repeat(stars)} {stars < 5 && 'or more'}
          </option>
        ))}
      </Pick>
      {countFilters(filters) > 0 && (
        <Button
          variant="ghost"
          onClick={() => {
            setFilters({
              bpmFrom: null,
              bpmTo: null,
              key: null,
              genre: null,
              artist: null,
              days: null,
              stars: null,
            });
            onDone();
          }}
        >
          <X />
          Clear
        </Button>
      )}
    </div>
  );
});
