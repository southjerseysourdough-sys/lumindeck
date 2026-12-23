import { useRef } from 'react';
import { useAnimationFrame } from '@/hooks/use-animation-frame';
import { useNudgeGesture } from '@/hooks/use-nudge-gesture';
import { useScratchGesture } from '@/hooks/use-scratch-gesture';
import { useWheelNudge } from '@/hooks/use-wheel-nudge';
import { predictPosition } from '@/lib/engine/clock';
import { ARM, armAngle, DECK, PLATTER } from '@/lib/gear/geometry';
import { drawTurntable, paintTurntable, type TurntableLayers } from '@/lib/gear/paint';
import { platterAngle, SECONDS_PER_TURN } from '@/lib/performance/platter';
import { deckSnapshot, engineClock, useEngineStore } from '@/stores/engine';
import { useKeyLabels } from '@/stores/keys';
import { usePerformanceStore } from '@/stores/performance';
import { usePlatterStore } from '@/stores/platter';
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

const circle = (radius: number) => ({
  left: percent(PLATTER.x - radius, DECK.width),
  top: percent(PLATTER.y - radius, DECK.height),
  width: percent(radius * 2, DECK.width),
  height: percent(radius * 2, DECK.height),
});
const recordBox = circle(PLATTER.record);
const rimBox = circle(PLATTER.rim);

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
  const keys = useKeyLabels();
  const playKeys = keys('play');
  const scratchKeys =
    `${keys('scratchBack').names[0] ?? ''} ${keys('scratchForward').names[0] ?? ''}`.trim();
  const brand = useEngineStore((s) => s.appInfo?.name ?? '');
  const cdj = usePlatterStore((s) => s.modes[deck] === 'cdj');
  const axis = usePlatterStore((s) => s.axis);
  const toggleMode = usePlatterStore((s) => s.toggleMode);
  const scratch = useScratchGesture(deck, loaded);
  const nudge = useNudgeGesture(deck, loaded);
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
    const { grabbedDeck, heldBends, heldScratches } = usePerformanceStore.getState();
    const held = grabbedDeck === deck || heldScratches.some((h) => h.deck === deck);
    const nudged = heldBends.some((b) => b.deck === deck);

    // A still deck costs nothing: skip the frame when nothing visible moved.
    const pose = `${recordAngle.toFixed(4)} ${motor.current.angle.toFixed(4)} ${arm.toFixed(5)} ${String(held)} ${String(nudged)} ${String(running)} ${String(loaded)}`;
    if (pose === drawn.current) return;
    drawn.current = pose;
    drawTurntable(ctx, layers.current.set, {
      loaded,
      running,
      held,
      nudged,
      recordAngle,
      motorAngle: motor.current.angle,
      armAngle: arm,
    });
  });

  const pull = {
    grip: { way: 'the way the record should turn', cursor: 'cursor-grab active:cursor-grabbing' },
    vertical: { way: 'up or down', cursor: 'cursor-ns-resize' },
    horizontal: { way: 'left or right', cursor: 'cursor-ew-resize' },
  }[axis];
  return (
    <div
      ref={plinthRef}
      className="gear-plinth"
      style={{ '--aspect': DECK.width / DECK.height } as React.CSSProperties}
    >
      <canvas ref={canvasRef} className="absolute inset-0 size-full" aria-hidden />
      <div
        data-testid={`rim-${letter}`}
        aria-hidden
        onPointerDownCapture={nudge.onPointerDownCapture}
        style={rimBox}
        className={`absolute touch-none rounded-full select-none ${loaded ? pull.cursor : ''}`}
      />
      <div
        role="img"
        aria-label={`Deck ${letter} record`}
        aria-description={
          loaded
            ? `Hold the left mouse button and move the mouse ${pull.way} to ${cdj ? 'nudge' : 'scratch'}. Turn the wheel to nudge.${scratchKeys && ` Keys to scratch: ${scratchKeys}.`}`
            : undefined
        }
        onPointerDownCapture={(cdj ? nudge : scratch).onPointerDownCapture}
        style={recordBox}
        className={`absolute touch-none rounded-full select-none ${
          !loaded ? '' : cdj ? pull.cursor : 'cursor-grab active:cursor-grabbing'
        }`}
      />
      <button
        type="button"
        className="gear-platter-mode"
        aria-label={`Deck ${letter} platter mode: ${cdj ? 'CDJ' : 'vinyl'}`}
        title={
          cdj
            ? 'CDJ: pulling the platter nudges. Click for vinyl.'
            : 'Vinyl: pulling the record scratches, pulling the rim nudges. Click for CDJ.'
        }
        onClick={() => {
          toggleMode(deck);
        }}
      >
        {cdj ? 'CDJ' : 'Vinyl'}
      </button>
      <button
        type="button"
        aria-label={playing ? 'Pause' : 'Play'}
        aria-keyshortcuts={playKeys.aria}
        aria-pressed={playing}
        disabled={!loaded}
        onClick={onTogglePlay}
        className="gear-start"
      >
        <span>Start</span>
        <span>Stop</span>
        <kbd>{playKeys.names[0]}</kbd>
      </button>
      <PitchControls deck={deck} letter={letter} />
    </div>
  );
}
