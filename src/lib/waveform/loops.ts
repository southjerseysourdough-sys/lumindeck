import type { DeckSnapshot } from '@/lib/engine/types';

/** A loop to show on a waveform, in seconds. Without an end it has only been started. */
export interface LoopMark {
  start: number;
  end?: number;
  on: boolean;
}

export function loopMarks(snap: DeckSnapshot | undefined, began: number | undefined): LoopMark[] {
  const marks: LoopMark[] = [];
  if (snap && snap.loopEnd > 0) {
    const rate = Math.max(snap.sampleRate, 1);
    marks.push({ start: snap.loopStart / rate, end: snap.loopEnd / rate, on: snap.looping });
  }
  if (began !== undefined) marks.push({ start: began, on: true });
  return marks;
}

/** Tints loops and draws their edges. One that is off stays as a faint outline. */
export function drawLoops(
  ctx: CanvasRenderingContext2D,
  marks: readonly LoopMark[],
  view: { width: number; height: number; leftSeconds: number; secondsPerPixel: number },
  color: string,
  dpr: number,
): void {
  const { width, height, leftSeconds, secondsPerPixel } = view;
  const line = Math.max(1, Math.round(1.5 * dpr));
  ctx.save();
  ctx.fillStyle = color;
  for (const { start, end, on } of marks) {
    const from = Math.round((start - leftSeconds) / secondsPerPixel);
    const to = end === undefined ? from : Math.round((end - leftSeconds) / secondsPerPixel);
    if (to < -line || from > width + line) continue;
    if (to > from) {
      const left = Math.max(from, 0);
      ctx.globalAlpha = on ? 0.28 : 0.08;
      ctx.fillRect(left, 0, Math.min(to, width) - left, height);
    }
    ctx.globalAlpha = on ? 1 : 0.4;
    ctx.fillRect(from, 0, line, height);
    if (to > from) ctx.fillRect(to - line, 0, line, height);
  }
  ctx.restore();
}
