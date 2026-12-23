import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Choice, ChoiceGroup } from '@/components/ui/choice';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Slider } from '@/components/ui/slider';
import { useLockedDrag } from '@/hooks/use-locked-drag';
import { SECONDS_PER_TURN } from '@/lib/performance/platter';
import { strokeSeconds, type StrokeAxis } from '@/lib/performance/scratch';
import { useKeyLabels } from '@/stores/keys';
import { DEFAULT_PLATTER, usePlatterStore } from '@/stores/platter';

const AXES: { axis: StrokeAxis; title: string; detail: string }[] = [
  { axis: 'vertical', title: 'Up and down', detail: 'Away from you is forward.' },
  { axis: 'horizontal', title: 'Left and right', detail: 'To the right is forward.' },
];

const seconds = (value: number) => `${value.toFixed(value < 1 ? 2 : 1)} s`;

/** A silent record to try the stroke on. */
function TestPad() {
  const disc = useRef<HTMLDivElement>(null);
  const moved = useRef(0);
  const [turns, setTurns] = useState(0);
  const { onPointerDownCapture } = useLockedDrag(true, {
    onStart: () => {
      moved.current = 0;
      setTurns(0);
    },
    onMove: (counts) => {
      moved.current += strokeSeconds(counts, usePlatterStore.getState()) / SECONDS_PER_TURN;
      if (disc.current) disc.current.style.rotate = `${String(moved.current)}turn`;
    },
    onEnd: () => {
      setTurns(moved.current);
    },
  });
  return (
    <div className="flex items-center gap-4">
      <div
        role="img"
        aria-label="Test record"
        onPointerDownCapture={onPointerDownCapture}
        className="size-28 shrink-0 cursor-grab touch-none rounded-full select-none active:cursor-grabbing"
      >
        <div
          ref={disc}
          className="relative size-full rounded-full border border-line-strong bg-[repeating-radial-gradient(circle,#0c0b0a_0_2px,#1b1917_2px_4px)]"
        >
          <span className="absolute top-1.5 left-1/2 h-6 w-1 -translate-x-1/2 rounded-full bg-lumen" />
          <span className="absolute inset-[34%] rounded-full bg-lumen/80" />
        </div>
      </div>
      <p className="text-sm text-fg-muted">
        Hold the record and pull to try it. It makes no sound.
        <span className="mt-1 block text-fg tabular-nums" aria-live="polite">
          Last pull: {turns.toFixed(2)} turns, {(turns * SECONDS_PER_TURN).toFixed(2)} s of music
        </span>
      </p>
    </div>
  );
}

function SliderRow({
  label,
  detail,
  value,
  text,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  detail: string;
  value: number;
  text: string;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-fg">{label}</span>
        <span className="font-semibold text-fg tabular-nums">{text}</span>
      </div>
      <Slider
        aria-label={label}
        aria-valuetext={text}
        min={min}
        max={max}
        step={step}
        value={[value]}
        onValueChange={([next]) => {
          if (next !== undefined) onChange(next);
        }}
      />
      <p className="text-xs text-fg-muted">{detail}</p>
    </div>
  );
}

function SettingsForm({ onClose }: { onClose: () => void }) {
  const { axis, degrees, startSeconds, brakeSeconds, change, reset } = usePlatterStore();
  const brakeKeys = useKeyLabels()('brake').hint;
  const changed =
    axis !== DEFAULT_PLATTER.axis ||
    degrees !== DEFAULT_PLATTER.degrees ||
    startSeconds !== DEFAULT_PLATTER.startSeconds ||
    brakeSeconds !== DEFAULT_PLATTER.brakeSeconds;
  return (
    <>
      <header className="flex flex-col gap-1 border-b border-line p-4 pr-14">
        <DialogTitle>Platters</DialogTitle>
        <DialogDescription>For both decks. Changes work right away.</DialogDescription>
      </header>
      <div className="flex min-h-0 flex-col gap-5 overflow-auto p-4">
        <ChoiceGroup legend="Mouse direction">
          <div className="grid grid-cols-2 gap-2">
            {AXES.map((choice) => (
              <Choice
                key={choice.axis}
                group="axis"
                checked={axis === choice.axis}
                onSelect={() => {
                  change({ axis: choice.axis });
                }}
                title={choice.title}
                detail={choice.detail}
              />
            ))}
          </div>
        </ChoiceGroup>
        <ChoiceGroup legend="Hand">
          <div className="flex flex-col gap-4">
            <SliderRow
              label="Sensitivity"
              detail="How far the record turns for 100 mouse counts. Lower is finer."
              value={degrees}
              text={`${String(degrees)}°`}
              min={5}
              max={180}
              step={5}
              onChange={(value) => {
                change({ degrees: value });
              }}
            />
            <TestPad />
          </div>
        </ChoiceGroup>
        <ChoiceGroup legend="Motor">
          <div className="flex flex-col gap-4">
            <SliderRow
              label="Start time"
              detail="From a standstill to full speed when you press play. Cues always start at once."
              value={startSeconds}
              text={startSeconds === 0 ? 'Instant' : seconds(startSeconds)}
              min={0}
              max={2}
              step={0.05}
              onChange={(value) => {
                change({ startSeconds: value });
              }}
            />
            <SliderRow
              label="Brake time"
              detail={`From full speed to a stop when you press brake${brakeKeys}.`}
              value={brakeSeconds}
              text={seconds(brakeSeconds)}
              min={0.1}
              max={4}
              step={0.05}
              onChange={(value) => {
                change({ brakeSeconds: value });
              }}
            />
          </div>
        </ChoiceGroup>
      </div>
      <footer className="flex items-center justify-between gap-2 border-t border-line p-4">
        <Button variant="ghost" onClick={reset} disabled={!changed}>
          Reset to defaults
        </Button>
        <Button onClick={onClose}>Done</Button>
      </footer>
    </>
  );
}

interface PlatterSettingsProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** How the platters feel under the mouse, and how fast their motors start and stop. */
export function PlatterSettings({ open, onOpenChange }: PlatterSettingsProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <SettingsForm
          onClose={() => {
            onOpenChange(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
