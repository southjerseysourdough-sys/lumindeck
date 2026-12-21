import { useEffect, useRef } from 'react';
import { predictPosition } from '@/lib/engine/clock';
import { useAnimationFrame } from '@/hooks/use-animation-frame';
import { useScratchGesture } from '@/hooks/use-scratch-gesture';
import { platterAngle } from '@/lib/performance/platter';
import { deckSnapshot, engineClock } from '@/stores/engine';
import { usePerformanceStore } from '@/stores/performance';

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

interface PlatterProps {
  deck: number;
  loaded: boolean;
}

/**
 * Turntable platter drawn every frame from the interpolated engine position, so it turns exactly
 * as the audio moves: forward, stopped or (once scratching lands) backward.
 */
export function Platter({ deck, loaded }: PlatterProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const colors = useRef({ vinyl: '', groove: '', label: '', mark: '', rim: '' });
  const { onPointerDown } = useScratchGesture(deck, loaded);

  useEffect(() => {
    colors.current = {
      vinyl: cssVar('--bg'),
      groove: cssVar('--surface-2'),
      label: cssVar(deck === 1 ? '--deck-b' : '--lumen'),
      mark: cssVar('--fg'),
      rim: cssVar('--line-strong'),
    };
  }, [deck]);

  useAnimationFrame((nowMs) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ratio = window.devicePixelRatio || 1;
    const size = Math.round(canvas.clientWidth * ratio);
    if (size === 0) return;
    if (canvas.width !== size || canvas.height !== size) {
      canvas.width = size;
      canvas.height = size;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const snap = deckSnapshot(deck);
    let angle = 0;
    if (snap && snap.trackId !== 0) {
      const position = engineClock.ready
        ? predictPosition(snap, engineClock.engineNs(nowMs))
        : snap.position;
      angle = platterAngle(position, snap.sampleRate);
    }

    const c = colors.current;
    const r = size / 2;
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.translate(r, r);

    ctx.beginPath();
    ctx.arc(0, 0, r - ratio, 0, Math.PI * 2);
    ctx.fillStyle = c.vinyl;
    ctx.fill();
    const held = usePerformanceStore.getState().grabbedDeck === deck;
    ctx.lineWidth = held ? 3 * ratio : ratio;
    ctx.strokeStyle = held ? c.label : c.rim;
    ctx.stroke();

    ctx.strokeStyle = c.groove;
    for (let groove = 0.42; groove < 0.95; groove += 0.065) {
      ctx.beginPath();
      ctx.arc(0, 0, r * groove, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.rotate(angle);
    ctx.globalAlpha = loaded ? 1 : 0.35;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.32, 0, Math.PI * 2);
    ctx.fillStyle = c.label;
    ctx.fill();

    ctx.fillStyle = c.mark;
    ctx.fillRect(-1.5 * ratio, -r * 0.94, 3 * ratio, r * 0.5);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.035, 0, Math.PI * 2);
    ctx.fillStyle = c.vinyl;
    ctx.fill();
    ctx.restore();
  });

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={`Deck ${deck === 1 ? 'B' : 'A'} platter`}
      aria-description={
        loaded ? 'Hold the left mouse button and move the mouse up or down to scratch.' : undefined
      }
      onPointerDown={onPointerDown}
      className={`aspect-square w-full max-w-[260px] min-w-[160px] touch-none select-none ${
        loaded ? 'cursor-grab active:cursor-grabbing' : ''
      }`}
    />
  );
}
