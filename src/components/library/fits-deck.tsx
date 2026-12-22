import { TEMPO_REACH, type MixReference } from '@/lib/library/harmony';
import { formatKey } from '@/lib/performance/key';
import { cn } from '@/lib/utils';
import { useLibraryStore } from '@/stores/library';
import { useNotationStore } from '@/stores/waveforms';

interface SwitchProps {
  label: string;
  value: string | null;
  hint: string;
  on: boolean;
  onToggle: () => void;
}

function Switch({ label, value, hint, on, onToggle }: SwitchProps) {
  return (
    <button
      type="button"
      aria-pressed={on}
      title={hint}
      // One that is on can always be switched off.
      disabled={value === null && !on}
      onClick={onToggle}
      className={cn(
        'flex h-full items-center gap-1.5 px-2.5 transition-colors duration-120 enabled:hover:bg-surface-3 disabled:opacity-50',
        on &&
          'bg-[color-mix(in_oklab,var(--strip-accent)_22%,transparent)] font-semibold text-[var(--strip-accent)]',
      )}
    >
      {label} <span className="tabular-nums">{value ?? '–'}</span>
    </button>
  );
}

/** Leaves only tracks that go with the deck that plays, by key, tempo or both. */
export function FitsDeck({ reference }: { reference: MixReference | null }) {
  const { fitsKey, fitsTempo } = useLibraryStore((s) => s.filters);
  const setFilters = useLibraryStore((s) => s.setFilters);
  const notation = useNotationStore((s) => s.notation);
  if (!reference && !fitsKey && !fitsTempo) return null;
  const letter = reference?.deck === 1 ? 'B' : 'A';
  const deck = reference ? `deck ${letter}` : 'a deck';
  return (
    <div
      role="group"
      aria-label={`Only tracks that go with ${deck}`}
      data-deck-color={letter}
      className="flex h-9 shrink-0 items-center divide-x divide-line overflow-hidden rounded-md border border-line text-xs whitespace-nowrap text-fg-muted"
    >
      <span className="px-2.5">
        Fits <b className="text-[var(--strip-accent)]">{reference ? letter : '–'}</b>
      </span>
      <Switch
        label="Key"
        value={reference?.key ? formatKey(reference.key, notation) : null}
        hint={`Only tracks whose key goes with ${deck}: the same key, one step round the wheel, or the same notes`}
        on={fitsKey}
        onToggle={() => {
          setFilters({ fitsKey: !fitsKey });
        }}
      />
      <Switch
        label="BPM"
        value={reference?.bpm?.toFixed(1) ?? null}
        hint={`Only tracks within ${String(TEMPO_REACH)}% of the tempo of ${deck}, or of half or double that`}
        on={fitsTempo}
        onToggle={() => {
          setFilters({ fitsTempo: !fitsTempo });
        }}
      />
    </div>
  );
}
