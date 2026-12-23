import { Activity, LibraryBig, Settings } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useEngineStore } from '@/stores/engine';
import { useKeyLabels } from '@/stores/keys';
import { useLibraryStore } from '@/stores/library';
import { usePerformanceStore } from '@/stores/performance';
import { useSettingsStore } from '@/stores/settings';
import { useSnapStore } from '@/stores/snap';
import { EngineStatus } from './engine-status';
import { RecordButton } from './record-button';

interface TopBarProps {
  statsOpen: boolean;
  onToggleStats: () => void;
}

export function TopBar({ statsOpen, onToggleStats }: TopBarProps) {
  const name = useEngineStore((s) => s.appInfo?.name ?? '');
  const engineUp = useEngineStore((s) => s.appInfo?.output.info != null);
  const deckCount = useEngineStore((s) => s.appInfo?.deckCount ?? 0);
  const focusDeck = usePerformanceStore((s) => s.focusDeck);
  const { snap, toggle: toggleSnap } = useSnapStore();
  const faderMode = usePerformanceStore((s) => s.faderMode);
  const libraryOpen = useLibraryStore((s) => s.open);
  const toggleLibrary = useLibraryStore((s) => s.toggle);
  const keys = useKeyLabels();
  const showSettings = useSettingsStore((s) => s.show);
  return (
    <header className="flex h-12 shrink-0 items-center gap-4 border-b border-line bg-surface-1 px-4 whitespace-nowrap max-[1250px]:gap-2.5">
      <div className="flex items-center gap-2">
        <span className="size-2.5 rounded-full bg-lumen shadow-glow" aria-hidden />
        <h1 className="text-sm font-semibold tracking-wide text-fg">{name}</h1>
      </div>
      {deckCount > 0 && (
        <button
          type="button"
          aria-pressed={libraryOpen}
          aria-keyshortcuts={keys('library').aria}
          title={`Library${keys('library').hint}: find tracks and load them`}
          onClick={toggleLibrary}
          className={cn(
            'hit flex h-8 items-center gap-2 rounded-md border px-3 text-xs transition-colors duration-120',
            libraryOpen
              ? 'border-lumen/60 bg-surface-3 text-fg'
              : 'border-line bg-surface-2 text-fg-muted hover:text-fg',
          )}
        >
          <LibraryBig className="size-4" aria-hidden />
          Library
        </button>
      )}
      {engineUp && <RecordButton />}
      <div className="flex-1" />
      {deckCount > 0 && (
        <div className="flex items-center gap-2 text-xs text-fg-muted" aria-live="polite">
          <button
            type="button"
            aria-haspopup="dialog"
            aria-keyshortcuts={keys('help').aria}
            onClick={() => {
              showSettings('keys');
            }}
            className="hit flex h-7 items-center gap-1.5 rounded-full border border-line bg-surface-2 px-3 transition-colors duration-120 hover:border-line-strong"
            data-deck-color={focusDeck === 1 ? 'B' : 'A'}
            title={`Show and change the keys${keys('help').hint}. They act on this deck, and with Shift on the other one.`}
          >
            Keys
            <span className="font-semibold text-[var(--strip-accent)]">
              Deck {focusDeck === 1 ? 'B' : 'A'}
            </span>
          </button>
          <span
            className="flex h-7 items-center rounded-full border border-line bg-surface-2 px-3"
            title={`Where the crossfader rests${keys('faderMode').hint}`}
          >
            Fader&nbsp;<span className="font-semibold text-fg">rest {faderMode}</span>
          </span>
          <button
            type="button"
            aria-pressed={snap}
            aria-keyshortcuts={keys('snap').aria}
            onClick={toggleSnap}
            className="hit flex h-7 items-center rounded-full border border-line bg-surface-2 px-3 transition-colors duration-120 hover:border-line-strong"
            title={`Snap${keys('snap').hint}. On: new cues and loops land on the beat, and hot cues keep it. Off: everything is exact.`}
          >
            Snap&nbsp;
            <span className={cn('font-semibold', snap ? 'text-fg' : 'text-fg-subtle')}>
              {snap ? 'beat' : 'off'}
            </span>
          </button>
        </div>
      )}
      {deckCount > 0 && (
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => {
            showSettings();
          }}
          aria-label="Settings"
          title="Settings: sound, platters, keybindings, MIDI, music folders and display"
          className="hit grid size-8 shrink-0 place-items-center rounded-md border border-line bg-surface-2 text-fg-muted transition-colors duration-120 hover:text-fg"
        >
          <Settings className="size-4" aria-hidden />
        </button>
      )}
      <EngineStatus />
      {engineUp && (
        <button
          type="button"
          aria-pressed={statsOpen}
          aria-label="Engine stats"
          title="Engine stats"
          onClick={onToggleStats}
          className={cn(
            'hit flex h-8 shrink-0 items-center gap-2 rounded-md border px-3 text-xs transition-colors duration-120 max-[1250px]:px-2',
            statsOpen
              ? 'border-lumen/60 bg-surface-3 text-fg'
              : 'border-line bg-surface-2 text-fg-muted hover:text-fg',
          )}
        >
          <Activity className="size-4" />
          <span className="max-[1250px]:hidden">Engine stats</span>
        </button>
      )}
    </header>
  );
}
