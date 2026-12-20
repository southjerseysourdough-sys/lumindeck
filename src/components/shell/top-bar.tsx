import { Activity } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useEngineStore } from '@/stores/engine';
import { EngineStatus } from './engine-status';

interface TopBarProps {
  statsOpen: boolean;
  onToggleStats: () => void;
}

export function TopBar({ statsOpen, onToggleStats }: TopBarProps) {
  const name = useEngineStore((s) => s.appInfo?.name ?? '');
  const engineUp = useEngineStore((s) => s.appInfo?.output != null);
  return (
    <header className="flex h-12 shrink-0 items-center gap-4 border-b border-line bg-surface-1 px-4">
      <div className="flex items-center gap-2">
        <span className="size-2.5 rounded-full bg-lumen shadow-glow" aria-hidden />
        <span className="text-sm font-semibold tracking-wide text-fg">{name}</span>
      </div>
      <div className="flex-1" />
      <EngineStatus />
      {engineUp && (
        <button
          type="button"
          aria-pressed={statsOpen}
          onClick={onToggleStats}
          className={cn(
            'flex h-8 items-center gap-2 rounded-md border px-3 text-xs transition-colors duration-120',
            statsOpen
              ? 'border-lumen/60 bg-surface-3 text-fg'
              : 'border-line bg-surface-2 text-fg-muted hover:text-fg',
          )}
        >
          <Activity className="size-4" />
          Engine stats
        </button>
      )}
    </header>
  );
}
