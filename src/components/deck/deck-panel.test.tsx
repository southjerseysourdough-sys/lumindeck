import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { AppInfo, DeckSnapshot } from '@/lib/engine/types';
import { useEngineStore } from '@/stores/engine';
import { useTracksStore } from '@/stores/tracks';
import { DeckPanel } from './deck-panel';

import { outputState } from '@/test/output';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(() => Promise.resolve(null)),
  Channel: vi.fn(),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(() => Promise.resolve(null)) }));

const appInfo: AppInfo = {
  name: 'Lumindeck',
  version: '0.1.0',
  output: outputState,
  deckCount: 1,
  libraryError: null,
  updates: false,
};

const playing: DeckSnapshot = {
  trackId: 7,
  playing: true,
  position: 48_000,
  rate: 1,
  framesReady: 480_000,
  framesTotal: 480_000,
  loading: false,
  engineTimeNs: 0,
  sampleRate: 48_000,
  pitch: 1,
  keyLock: false,
  keyShift: 0,
  cue: 0,
  previewing: false,
  loopStart: 0,
  loopEnd: 0,
  looping: false,
  lapped: false,
  reverse: false,
  sync: false,
  following: false,
  leading: false,
};

function renderDeck() {
  return render(
    <TooltipProvider>
      <DeckPanel deck={0} />
    </TooltipProvider>,
  );
}

afterEach(() => {
  cleanup();
  useEngineStore.setState({ appInfo: null, decks: [], stats: null });
  useTracksStore.setState({ decks: {} });
});

describe('DeckPanel', () => {
  it('renders the empty state', () => {
    useEngineStore.setState({ appInfo });
    renderDeck();
    expect(screen.getByText('No track loaded')).toBeDefined();
    expect(screen.getByText(/or open the library \(L\)/)).toBeDefined();
    expect(screen.getByRole('button', { name: 'Play' })).toHaveProperty('disabled', true);
  });

  it('shows a loaded, playing track and survives engine updates', () => {
    useEngineStore.setState({ appInfo, decks: [playing] });
    useTracksStore.setState({
      decks: {
        0: {
          pending: false,
          track: {
            deck: 0,
            trackId: 7,
            sampleRate: 48_000,
            info: {
              path: 'C:/music/song.flac',
              title: 'song',
              artist: 'Singer',
              sourceSampleRate: 44_100,
              sourceChannels: 2,
              durationSeconds: 10,
            },
          },
        },
      },
    });
    renderDeck();
    expect(screen.getByText('song')).toBeDefined();
    expect(screen.getByText(/^Singer/)).toBeDefined();
    expect(screen.getByRole('button', { name: 'Pause' })).toHaveProperty('disabled', false);
    // Many engine events in a row must not loop or re-render endlessly.
    act(() => {
      for (let i = 0; i < 100; i += 1) {
        useEngineStore.getState().ingest(
          {
            sentAtNs: i * 16_000_000,
            decks: [{ ...playing, position: 48_000 + i * 768 }],
            mixer: {
              crossfader: 0,
              curve: 'blend',
              masterDb: 0,
              masterPeak: 0,
              limiterDb: 0,
              phones: { output: 'off', mix: 0, levelDb: -12 },
              fx: [],
              channels: [],
            },
            stats: null,
            recording: null,
          },
          i * 16,
        );
      }
    });
    expect(screen.getByRole('button', { name: 'Pause' })).toBeDefined();
  });
});
