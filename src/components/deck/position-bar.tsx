import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { predictPosition } from '@/lib/engine/clock';
import { formatTime } from '@/lib/format';
import { useAnimationFrame } from '@/hooks/use-animation-frame';
import { deckSnapshot, engineClock } from '@/stores/engine';

interface PositionBarProps {
  deck: number;
  disabled: boolean;
  onSeek: (seconds: number) => void;
}

const SEEK_STEP_SECONDS = 5;

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/**
 * Track position: played part, decoded part and a glowing playhead, drawn every frame from the
 * interpolated engine position. Click or drag to seek; arrow keys step five seconds.
 * The full waveform replaces the plain bar in phase 3.
 */
export function PositionBar({ deck, disabled, onSeek }: PositionBarProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragFraction = useRef<number | null>(null);
  const lastAria = useRef({ second: -1, duration: -1 });
  const colors = useRef({ track: '', decoded: '', played: '', head: '', glow: '' });

  useEffect(() => {
    colors.current = {
      track: cssVar('--surface-2'),
      decoded: cssVar('--surface-3'),
      played: cssVar(deck === 1 ? '--deck-b-deep' : '--lumen-deep'),
      head: cssVar(deck === 1 ? '--deck-b' : '--lumen-bright'),
      glow: cssVar(deck === 1 ? '--deck-b' : '--lumen'),
    };
  }, [deck]);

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
    const decodedFraction = total > 0 && snap ? snap.framesReady / total : 0;

    const c = colors.current;
    const barHeight = Math.round(height * 0.36);
    const barY = Math.round((height - barHeight) / 2);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = c.track;
    ctx.fillRect(0, barY, width, barHeight);
    if (total > 0) {
      ctx.fillStyle = c.decoded;
      ctx.fillRect(0, barY, width * Math.min(decodedFraction, 1), barHeight);
      ctx.fillStyle = c.played;
      ctx.fillRect(0, barY, width * playedFraction, barHeight);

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
      aria-label="Track position"
      aria-valuemin={0}
      aria-disabled={disabled}
      className="h-14 w-full cursor-pointer rounded-md bg-surface-1 aria-disabled:cursor-default"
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
