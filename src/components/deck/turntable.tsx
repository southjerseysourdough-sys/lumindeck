import { useRef } from 'react';
import { useAnimationFrame } from '@/hooks/use-animation-frame';
import { useScratchGesture } from '@/hooks/use-scratch-gesture';
import { useWheelNudge } from '@/hooks/use-wheel-nudge';
import { predictPosition } from '@/lib/engine/clock';
import { ARM, armAngle, DECK, PLATTER } from '@/lib/gear/geometry';
import { drawTurntable, paintTurntable, type TurntableLayers } from '@/lib/gear/paint';
import { platterAngle, SECONDS_PER_TURN } from '@/lib/performance/platter';
import { deckSnapshot, engineClock, useEngineStore } from '@/stores/engine';
import { usePerformanceStore } from '@/stores/performance';
import { PitchControls } from './pitch-controls';

interface TurntableProps {
  deck: number;
  letter: string;
  /** Printed on the record label. */
  title: string;
  loaded: boolean;
  playing: boolean;
  onTogglePlay: () => void;
}

const percent = (value: number, of: number) => `${((value / of) * 100).toFixed(3)}%`;

const platterBox = {
  left: percent(PLATTER.x - PLATTER.record, DECK.width),
  top: percent(PLATTER.y - PLATTER.record, DECK.height),
  width: percent(PLATTER.record * 2, DECK.width),
  height: percent(PLATTER.record * 2, DECK.height),
};

/**
 * A turntable seen from above. Everything that moves is a readout of the engine: the record
 * turns with the audio position, the rim turns with the motor (so it keeps going under a held
 * record), and the tonearm tracks progress through the track.
 */
export function Turntable({ deck, letter, title, loaded, playing, onTogglePlay }: TurntableProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layers = useRef<{ key: string; set: TurntableLayers } | null>(null);
  const motor = useRef({ angle: 0, at: 0 });
  const drawn = useRef('');
  const brand = useEngineStore((s) => s.appInfo?.name ?? '');
  const { onPointerDownCapture } = useScratchGesture(deck, loaded);
  const plinthRef = useRef<HTMLDivElement>(null);
  useWheelNudge(plinthRef, deck, loaded);

  useAnimationFrame((nowMs) => {
    const canvas = canvasRef.current;
    if (!canvas || canvas.clientWidth === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = Math.round(canvas.clientWidth * (window.devicePixelRatio || 1));
    const key = [width, title, brand].join('\n');
    if (layers.current?.key !== key) {
      const k = width / DECK.width;
      canvas.width = width;
      canvas.height = Math.round(DECK.height * k);
      const ink = getComputedStyle(canvas).getPropertyValue('--strip-accent').trim() || '#ffb347';
      layers.current = { key, set: paintTurntable(k, { ink, letter, title, brand }) };
      drawn.current = '';
    }

    const snap = deckSnapshot(deck);
    const running = loaded && (snap?.playing ?? false);
    const elapsed = Math.min(100, nowMs - motor.current.at) / 1000;
    motor.current.at = nowMs;
    const speed = snap?.reverse ? -snap.pitch : (snap?.pitch ?? 0);
    // Without the motor the platter runs out together with the record.
    const turning = running ? speed : loaded ? (snap?.rate ?? 0) : 0;
    if (turning !== 0) {
      const turns = (elapsed * turning) / SECONDS_PER_TURN;
      motor.current.angle = (motor.current.angle + turns * Math.PI * 2) % (Math.PI * 2);
    }

    let recordAngle = 0;
    let arm: number = ARM.parked;
    if (loaded && snap && snap.trackId !== 0) {
      const position = engineClock.ready
        ? predictPosition(snap, engineClock.engineNs(nowMs))
        : snap.position;
      recordAngle = platterAngle(position, snap.sampleRate);
      arm = armAngle(snap.framesTotal > 0 ? position / snap.framesTotal : 0);
    }
    const held = usePerformanceStore.getState().grabbedDeck === deck;

    // A still deck costs nothing: skip the frame when nothing visible moved.
    const pose = `${recordAngle.toFixed(4)} ${motor.current.angle.toFixed(4)} ${arm.toFixed(5)} ${String(held)} ${String(running)} ${String(loaded)}`;
    if (pose === drawn.current) return;
    drawn.current = pose;
    drawTurntable(ctx, layers.current.set, {
      loaded,
      running,
      held,
      recordAngle,
      motorAngle: motor.current.angle,
      armAngle: arm,
    });
  });

  return (
    <div
      ref={plinthRef}
      className="gear-plinth"
      style={{ '--aspect': DECK.width / DECK.height } as React.CSSProperties}
    >
      <canvas ref={canvasRef} className="absolute inset-0 size-full" aria-hidden />
      <div
        role="img"
        aria-label={`Deck ${letter} record`}
        aria-description={
          loaded
            ? 'Hold the left mouse button and move the mouse up or down to scratch. Turn the wheel to nudge.'
            : undefined
        }
        onPointerDownCapture={onPointerDownCapture}
        style={platterBox}
        className={`absolute touch-none rounded-full select-none ${
          loaded ? 'cursor-grab active:cursor-grabbing' : ''
        }`}
      />
      <button
        type="button"
        aria-label={playing ? 'Pause' : 'Play'}
        aria-pressed={playing}
        disabled={!loaded}
        onClick={onTogglePlay}
        className="gear-start"
      >
        <span>Start</span>
        <span>Stop</span>
        <kbd>Space</kbd>
      </button>
      <PitchControls deck={deck} letter={letter} />
    </div>
  );
}
