import type { HotCue } from '@/lib/engine/types';

/** A cue to mark on a waveform. */
export interface CueMark {
  seconds: number;
  /** End of a saved loop. */
  end?: number;
  color: string;
  /** Written on the flag of a hot cue. The cue point has none and points up from below. */
  number?: string;
}

/** Collects what to mark: the hot cues in their colours, then the cue point. */
export function cueMarks(
  hotCues: readonly (HotCue | null)[] | undefined,
  cueSeconds: number,
  colors: readonly string[],
  cueColor: string,
): CueMark[] {
  const marks: CueMark[] = [{ seconds: cueSeconds, color: cueColor }];
  hotCues?.forEach((cue, slot) => {
    if (!cue) return;
    const mark: CueMark = {
      seconds: cue.seconds,
      color: colors[slot] ?? cueColor,
      number: String(slot + 1),
    };
    if (cue.end !== null) mark.end = cue.end;
    marks.push(mark);
  });
  return marks;
}

export function cueColors(): string[] {
  const style = getComputedStyle(document.documentElement);
  return Array.from({ length: 8 }, (_, n) =>
    style.getPropertyValue(`--cue-${String(n + 1)}`).trim(),
  );
}

/** Draws cues over a waveform. `flags` adds the numbers, for where there is room. */
export function drawCues(
  ctx: CanvasRenderingContext2D,
  marks: readonly CueMark[],
  view: { width: number; height: number; leftSeconds: number; secondsPerPixel: number },
  dpr: number,
  flags: boolean,
): void {
  const { width, height, leftSeconds, secondsPerPixel } = view;
  const line = Math.max(1, Math.round(1.5 * dpr));
  const size = Math.round((flags ? 13 : 5) * dpr);
  for (const { seconds, end, color, number } of marks) {
    const x = Math.round((seconds - leftSeconds) / secondsPerPixel);
    if (end !== undefined) {
      // A bar along the top, so that it does not look like the loop that is on.
      const from = Math.max(x, 0);
      const to = Math.min(Math.round((end - leftSeconds) / secondsPerPixel), width);
      ctx.fillStyle = color;
      if (to > from) ctx.fillRect(from, 0, to - from, Math.round(3 * dpr));
    }
    if (x < -size || x > width + size) continue;
    ctx.fillStyle = color;
    if (number === undefined) {
      const reach = Math.round((flags ? 6 : 4) * dpr);
      ctx.beginPath();
      ctx.moveTo(x, height - reach * 1.5);
      ctx.lineTo(x + reach, height);
      ctx.lineTo(x - reach, height);
      ctx.fill();
      continue;
    }
    ctx.fillRect(x, 0, line, height);
    ctx.fillRect(x, 0, size, size);
    if (flags) {
      ctx.fillStyle = '#0c0b0a';
      ctx.font = `700 ${String(Math.round(10 * dpr))}px "Segoe UI", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(number, x + size / 2, size / 2 + dpr * 0.5);
    }
  }
}
