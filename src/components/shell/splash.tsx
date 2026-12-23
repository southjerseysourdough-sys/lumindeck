import { useEffect, useRef, useState } from 'react';
import { animate, createTimeline } from 'animejs';
import { motionAllowed } from '@/lib/motion';

/** Longer than this nobody waits for a picture, whatever the engine does. */
const LONGEST_MS = 4000;

/**
 * The mark lights up while the engine starts, and makes way as soon as both are done. A click or a key
 * ends it at once. Without movement there is nothing to show, so then it is left out.
 */
export function Splash({ name, ready }: { name: string; ready: boolean }) {
  const [shown, setShown] = useState(motionAllowed);
  const [lit, setLit] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const leaving = skipped || (ready && lit);

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const part = (what: string) => element.querySelectorAll(`[data-part="${what}"]`);
    const show = createTimeline({
      defaults: { ease: 'out(3)' },
      onComplete: () => {
        setLit(true);
      },
    })
      .add(part('dot'), { opacity: [0, 1], scale: [0.2, 1], duration: 300 }, 0)
      .add(part('ring'), { strokeDashoffset: [75, 0], duration: 700, ease: 'inOut(3)' }, 80)
      .add(part('glow'), { opacity: [0, 1], duration: 500 }, 420)
      .add(part('name'), { opacity: [0, 1], y: [8, 0], duration: 320 }, 520);
    const skip = () => {
      setSkipped(true);
    };
    const late = setTimeout(skip, LONGEST_MS);
    window.addEventListener('keydown', skip, { once: true });
    return () => {
      clearTimeout(late);
      window.removeEventListener('keydown', skip);
      show.revert();
    };
  }, []);

  useEffect(() => {
    if (!leaving || !root.current) return;
    const leave = animate(root.current, {
      opacity: 0,
      duration: 220,
      ease: 'out(2)',
      onComplete: () => {
        setShown(false);
      },
    });
    return () => {
      leave.pause();
    };
  }, [leaving]);

  if (!shown) return null;
  return (
    <div
      ref={root}
      data-testid="splash"
      aria-hidden
      className="fixed inset-0 z-[60] grid place-items-center bg-bg"
      style={{ pointerEvents: leaving ? 'none' : 'auto' }}
      onPointerDown={() => {
        setSkipped(true);
      }}
    >
      <div className="flex flex-col items-center gap-5">
        <svg viewBox="0 0 200 200" className="size-40 overflow-visible" fill="none">
          <defs>
            <radialGradient id="splash-glow">
              <stop offset="52%" stopColor="var(--lumen)" stopOpacity="0" />
              <stop offset="70%" stopColor="var(--lumen)" stopOpacity="0.32" />
              <stop offset="100%" stopColor="var(--lumen)" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="splash-ring" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="var(--lumen-bright)" />
              <stop offset="100%" stopColor="var(--lumen-deep)" />
            </linearGradient>
          </defs>
          <circle data-part="glow" cx="100" cy="100" r="98" fill="url(#splash-glow)" />
          <circle cx="100" cy="100" r="72" stroke="var(--surface-3)" strokeWidth="13" />
          <circle
            data-part="ring"
            cx="100"
            cy="100"
            r="72"
            stroke="url(#splash-ring)"
            strokeWidth="13"
            strokeLinecap="butt"
            pathLength={100}
            strokeDasharray="75 100"
            transform="rotate(-90 100 100)"
          />
          <circle
            data-part="dot"
            cx="100"
            cy="100"
            r="10"
            fill="var(--lumen-bright)"
            style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
          />
        </svg>
        <p data-part="name" className="h-8 text-2xl font-semibold tracking-wide text-fg">
          {name}
        </p>
      </div>
    </div>
  );
}
