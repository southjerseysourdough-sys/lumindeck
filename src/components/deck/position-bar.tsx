import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { predictPosition } from '@/lib/engine/clock';
import { formatTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAnimationFrame } from '@/hooks/use-animation-frame';
import { BINS_PER_SECOND } from '@/lib/waveform/bins';
import { bandColors, drawColumns, type BandColors } from '@/lib/waveform/draw';
import { cueColors, cueMarks, drawCues } from '@/lib/waveform/cues';
import { drawLoops, loopMarks } from '@/lib/waveform/loops';
import { deckCues } from '@/stores/cues';
import { deckSnapshot, engineClock } from '@/stores/engine';
import { loopStart } from '@/stores/loops';
import { deckWaveform, useWaveColorStore } from '@/stores/waveforms';

interface PositionBarProps {
  deck: number;
  disabled: boolean;
  compact?: boolean;
  onSeek: (seconds: number) => void;
}

const SEEK_STEP_SECONDS = 5;

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/**
 * The whole track as a waveform, with the played part dimmed and a glowing playhead, drawn every
 * frame from the interpolated engine position. It fills in while the track decodes. Click or drag
 * to seek; arrow keys step five seconds.
 */
export function PositionBar({ deck, disabled, compact = false, onSeek }: PositionBarProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragFraction = useRef<number | null>(null);
  const lastAria = useRef({ second: -1, duration: -1 });
  const colors = useRef({ line: '', head: '', glow: '' });
  const bands = useRef<BandColors>(['', '', '']);
  const choice = useWaveColorStore((s) => s.colors);
  const cues = useRef<string[]>([]);
  const picture = useRef<{ key: string; canvas: OffscreenCanvas } | null>(null);

  useEffect(() => {
    colors.current = {
      line: cssVar('--surface-3'),
      head: cssVar(deck === 1 ? '--deck-b' : '--lumen-bright'),
      glow: cssVar(deck === 1 ? '--deck-b' : '--lumen'),
    };
    bands.current = bandColors(deck, choice);
    cues.current = cueColors();
  }, [deck, choice]);

  useAnimationFrame((nowMs) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const snap = deckSnapshot(deck);
    const total = snap && snap.trackId !== 0 ? snap.framesTotal : 0;
    let position = 0;
    if (snap && total > 0) {
      position = engineClock.ready
        ? predictPosition(snap, engineClock.engineNs(nowMs))
        : snap.position;
    }
    const sampleRate = Math.max(snap?.sampleRate ?? 0, 1);
    const second = disabled ? 0 : Math.floor(position / sampleRate);
    const duration = disabled ? 0 : Math.floor(total / sampleRate);
    if (second !== lastAria.current.second) {
      canvas.setAttribute('aria-valuenow', String(second));
      canvas.setAttribute('aria-valuetext', formatTime(second));
      lastAria.current.second = second;
    }
    if (duration !== lastAria.current.duration) {
      canvas.setAttribute('aria-valuemax', String(duration));
      lastAria.current.duration = duration;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const width = Math.round(canvas.clientWidth * dpr);
    const height = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    const playedFraction = dragFraction.current ?? (total > 0 ? position / total : 0);

    const c = colors.current;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = c.line;
    ctx.fillRect(0, Math.round(height / 2), width, Math.max(1, Math.round(dpr)));
    if (total > 0) {
      const waveform = deckWaveform(deck);
      if (waveform && waveform.trackId === snap?.trackId) {
        const { bins, trackId } = waveform;
        const binsPerPixel = ((total / sampleRate) * BINS_PER_SECOND) / width;
        const key = [trackId, bins.count, width, height, binsPerPixel, ...bands.current].join(' ');
        if (picture.current?.key !== key) {
          const drawing = new OffscreenCanvas(width, height);
          const pen = drawing.getContext('2d');
          if (pen)
            drawColumns(pen, bins, { width, height, firstBin: 0, binsPerPixel }, bands.current);
          picture.current = { key, canvas: drawing };
        }
        const played = Math.round(width * playedFraction);
        const strip = (from: number, to: number, opacity: number) => {
          if (to <= from || !picture.current) return;
          ctx.globalAlpha = opacity;
          const size = to - from;
          ctx.drawImage(picture.current.canvas, from, 0, size, height, from, 0, size, height);
          ctx.globalAlpha = 1;
        };
        strip(0, played, 0.35);
        strip(played, width, 1);
      }

      const set = deckCues(deck);
      const hotCues = set?.trackId === snap?.trackId ? set?.cues : undefined;
      const marks = cueMarks(hotCues, (snap?.cue ?? 0) / sampleRate, cues.current, c.head);
      const secondsPerPixel = total / sampleRate / width;
      const view = { width, height, leftSeconds: 0, secondsPerPixel };
      drawLoops(ctx, loopMarks(snap, loopStart(deck)), view, c.head, dpr);
      drawCues(ctx, marks, view, dpr, false);

      const x = Math.round(width * playedFraction);
      ctx.save();
      ctx.shadowColor = c.glow;
      ctx.shadowBlur = 10 * dpr;
      ctx.fillStyle = c.head;
      ctx.fillRect(x - Math.round(dpr), 0, Math.max(2, Math.round(2 * dpr)), height);
      ctx.restore();
    }
  });

  const fractionAt = (event: PointerEvent<HTMLCanvasElement>): number => {
    const rect = event.currentTarget.getBoundingClientRect();
    return Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1);
  };

  const durationSeconds = (): number => {
    const snap = deckSnapshot(deck);
    return snap && snap.sampleRate > 0 ? snap.framesTotal / snap.sampleRate : 0;
  };

  const currentSeconds = (): number => {
    const snap = deckSnapshot(deck);
    if (!snap || snap.sampleRate === 0) return 0;
    return predictPosition(snap, engineClock.engineNs(performance.now())) / snap.sampleRate;
  };

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragFraction.current = fractionAt(event);
  };
  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    if (dragFraction.current !== null) dragFraction.current = fractionAt(event);
  };
  const onPointerUp = (event: PointerEvent<HTMLCanvasElement>) => {
    if (dragFraction.current === null) return;
    const fraction = fractionAt(event);
    dragFraction.current = null;
    onSeek(fraction * durationSeconds());
  };
  const onKeyDown = (event: KeyboardEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    const now = currentSeconds();
    if (event.key === 'ArrowRight') onSeek(Math.min(now + SEEK_STEP_SECONDS, durationSeconds()));
    else if (event.key === 'ArrowLeft') onSeek(Math.max(now - SEEK_STEP_SECONDS, 0));
    else if (event.key === 'Home') onSeek(0);
    else return;
    event.preventDefault();
  };

  return (
    <canvas
      ref={canvasRef}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={`Deck ${deck === 1 ? 'B' : 'A'} track position`}
      aria-valuemin={0}
      aria-disabled={disabled}
      className={cn(
        'w-full cursor-pointer rounded-md bg-surface-1 aria-disabled:cursor-default',
        compact ? 'h-10' : 'h-14',
      )}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        dragFraction.current = null;
      }}
      onKeyDown={onKeyDown}
    />
  );
}
