import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** One of several radio buttons, as a card with an explanation. */
function Choice({
  group,
  checked,
  disabled = false,
  onSelect,
  title,
  detail,
}: {
  group: string;
  checked: boolean;
  disabled?: boolean;
  onSelect: () => void;
  title: string;
  detail?: ReactNode;
}) {
  return (
    <label
      className={cn(
        'flex min-h-9 items-center gap-3 rounded-md border px-3 py-2 transition-colors duration-120',
        'has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-lumen',
        checked ? 'border-lumen/60 bg-surface-3' : 'border-line bg-surface-2',
        disabled ? 'opacity-50' : 'hover:bg-surface-3',
      )}
    >
      <input
        type="radio"
        name={group}
        checked={checked}
        disabled={disabled}
        onChange={onSelect}
        className="size-4 shrink-0 accent-lumen outline-none"
      />
      <span className="min-w-0">
        <span className="block truncate text-fg">{title}</span>
        {detail && <span className="block text-xs text-fg-muted">{detail}</span>}
      </span>
    </label>
  );
}

/** A titled group of settings. */
function ChoiceGroup({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-xs font-semibold tracking-wider text-fg-muted uppercase">
        {legend}
      </legend>
      {children}
    </fieldset>
  );
}

export { Choice, ChoiceGroup };
