import { Palette, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useAnimationFrame } from '@/hooks/use-animation-frame';
import { predictPosition } from '@/lib/engine/clock';
import { bandColors, drawGrid, ScrollingTiles, type BandColors } from '@/lib/waveform/draw';
import { cueColors, cueMarks, drawCues } from '@/lib/waveform/cues';
import { drawLoops, loopMarks } from '@/lib/waveform/loops';
import { deckCues } from '@/stores/cues';
import { deckSnapshot, engineClock } from '@/stores/engine';
import { loopStart } from '@/stores/loops';
import { useTrackDragStore } from '@/stores/track-drag';
import { useTracksStore } from '@/stores/tracks';
import {
  deckWaveform,
  useFactsStore,
  useWaveColorStore,
  useZoomStore,
  ZOOM_SECONDS,
} from '@/stores/waveforms';

/**
 * One deck's sound sliding past a fixed playhead. The width shows time as it will be heard, so the
 * pitch fader stretches the picture and two decks at the same tempo line up beat for beat.
 */
function ScrollingWaveform({ deck, letter }: { deck: number; letter: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tiles = useRef<ScrollingTiles | null>(null);
  const colors = useRef<BandColors | null>(null);
  const choice = useWaveColorStore((s) => s.colors);
  const cues = useRef<{ hot: string[]; point: string } | null>(null);
  const drawn = useRef('');
  const empty = useTracksStore((s) => !s.decks[deck]?.track && !s.decks[deck]?.pending);
  const dropping = useTrackDragStore((s) => s.deck === deck);

  useEffect(() => {
    colors.current = bandColors(deck, choice);
    drawn.current = '';
  }, [deck, choice]);

  useAnimationFrame((nowMs) => {
    const canvas = canvasRef.current;
    if (!canvas || canvas.clientWidth === 0) return;
    const dpr = window.devicePixelRatio || 1;
    const width = Math.round(canvas.clientWidth * dpr);
    const height = Math.round(canvas.clientHeight * dpr);

    const snap = deckSnapshot(deck);
    const waveform = deckWaveform(deck);
    // For a moment after a load the engine still reports the previous track.
    const shown = waveform?.trackId === snap?.trackId ? waveform : undefined;
    let centreSeconds = 0;
    let secondsPerPixel = 0;
    if (snap && shown) {
      const position = engineClock.ready
        ? predictPosition(snap, engineClock.engineNs(nowMs))
        : snap.position;
      centreSeconds = position / Math.max(snap.sampleRate, 1);
      const seconds = ZOOM_SECONDS[useZoomStore.getState().zoom] ?? 8;
      secondsPerPixel = (seconds * Math.max(snap.pitch, 0.01)) / width;
    }

    // Nothing moved: leave the picture alone.
    const tempo = shown && useFactsStore.getState().decks[deck]?.tempo;
    const set = deckCues(deck);
    const hotCues = set?.trackId === snap?.trackId ? set?.cues : undefined;
    const cueSeconds = (snap?.cue ?? 0) / Math.max(snap?.sampleRate ?? 0, 1);
    const loops = loopMarks(snap, loopStart(deck));
    const loopKey = loops.map((l) => [l.start, l.end, l.on].join());
    const marked = [
      cueSeconds,
      hotCues?.map((c) => c && [c.seconds, c.end].join()).join(';'),
      ...loopKey,
    ];
    const place = [width, height, centreSeconds, secondsPerPixel, ...marked];
    const key = [shown?.trackId, shown?.bins.count, tempo != null, ...place].join(' ');
    if (key === drawn.current) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    drawn.current = key;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.clearRect(0, 0, width, height);
    if (!shown) return;
    tiles.current ??= new ScrollingTiles();
    colors.current ??= bandColors(deck, choice);
    const view = { width, height, centreSeconds, secondsPerPixel };
    tiles.current.draw(ctx, shown.bins, view, colors.current, shown.trackId);
    if (tempo) drawGrid(ctx, tempo, view, dpr);
    cues.current ??= { hot: cueColors(), point: bandColors(deck, 'deck')[1] };
    const marks = cueMarks(hotCues, cueSeconds, cues.current.hot, cues.current.point);
    const leftSeconds = centreSeconds - (width / 2) * secondsPerPixel;
    const area = { width, height, leftSeconds, secondsPerPixel };
    drawLoops(ctx, loops, area, cues.current.point, dpr);
    drawCues(ctx, marks, area, dpr, true);
  });

  return (
    <div
      className="wave-lane"
      data-deck-index={deck}
      data-deck-color={letter}
      data-dropping={dropping || undefined}
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`Deck ${letter} waveform around the playhead`}
      />
      {empty && (
        <p className="wave-empty">
          <span>
            <b>Deck {letter}</b> is empty. Drop a track here.
          </span>
        </p>
      )}
    </div>
  );
}

/** Both decks' scrolling waveforms under one playhead, with a shared zoom. */
export function WaveformBand({ deckCount }: { deckCount: number }) {
  const bandRef = useRef<HTMLElement>(null);
  const zoom = useZoomStore((s) => s.zoom);
  const zoomBy = useZoomStore((s) => s.zoomBy);
  const seconds = String(ZOOM_SECONDS[zoom]);
  const byBand = useWaveColorStore((s) => s.colors === 'bands');
  const toggleColors = useWaveColorStore((s) => s.toggle);

  // React's own wheel listener is passive, so it could not stop the page from scrolling.
  useEffect(() => {
    const band = bandRef.current;
    if (!band) return;
    let turned = 0;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      turned += event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? event.deltaY : event.deltaY * 33;
      const steps = Math.trunc(turned / 100);
      if (steps === 0) return;
      turned -= steps * 100;
      zoomBy(-steps);
    };
    band.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      band.removeEventListener('wheel', onWheel);
    };
  }, [zoomBy]);

  return (
    <section ref={bandRef} className="wave-band" aria-label="Waveforms">
      <div className="wave-lanes">
        {['A', 'B'].slice(0, deckCount).map((letter, deck) => (
          <ScrollingWaveform key={letter} deck={deck} letter={letter} />
        ))}
        <span className="wave-playhead" aria-hidden />
      </div>
      <div className="wave-zoom" role="group" aria-label="Waveform view">
        <button
          type="button"
          aria-label="Zoom in"
          title={`Zoom in (mouse wheel). Showing ${seconds} seconds.`}
          disabled={zoom === 0}
          onClick={() => {
            zoomBy(1);
          }}
        >
          <ZoomIn aria-hidden />
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          title={`Zoom out (mouse wheel). Showing ${seconds} seconds.`}
          disabled={zoom === ZOOM_SECONDS.length - 1}
          onClick={() => {
            zoomBy(-1);
          }}
        >
          <ZoomOut aria-hidden />
        </button>
        <button
          type="button"
          aria-label="A colour for each band"
          aria-pressed={byBand}
          title={
            byBand
              ? 'Lows are red, mids green, highs white. Click for the colours of the decks.'
              : 'Click for a colour for each band: lows red, mids green, highs white.'
          }
          onClick={toggleColors}
        >
          <Palette aria-hidden />
        </button>
      </div>
    </section>
  );
}
