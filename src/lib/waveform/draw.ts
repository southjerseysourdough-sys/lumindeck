import type { TrackTempo } from '@/lib/engine/types';
import { BINS_PER_SECOND, type WaveformBins } from './bins';

/** Colours for lows, mids and highs. */
export type BandColors = readonly [string, string, string];

/** Lows are the tall body, highs the bright core: each band is drawn a little shorter. */
const BAND_HEIGHT = [1, 0.82, 0.62] as const;

/** A hue for each deck, or one for each band. */
export type WaveColors = 'deck' | 'bands';

/** Reads a deck's band colours from the design tokens. */
export function bandColors(deck: number, choice: WaveColors): BandColors {
  const set = choice === 'bands' ? 'bands' : deck === 1 ? 'b' : 'a';
  const style = getComputedStyle(document.documentElement);
  const read = (band: string) => style.getPropertyValue(`--wave-${set}-${band}`).trim();
  return [read('low'), read('mid'), read('high')];
}

/**
 * Draws columns `0..width` of a waveform, mirrored about the middle. Column x shows the bins from
 * `firstBin + x * binsPerPixel`.
 */
export function drawColumns(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  bins: WaveformBins,
  view: { width: number; height: number; firstBin: number; binsPerPixel: number },
  colors: BandColors,
): void {
  const { width, height, firstBin, binsPerPixel } = view;
  ctx.clearRect(0, 0, width, height);
  colors.forEach((color, band) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let x = 0; x < width; x += 1) {
      const from = firstBin + x * binsPerPixel;
      const level = bins.level(band, from, from + binsPerPixel) * (BAND_HEIGHT[band] ?? 1);
      if (level === 0) continue;
      const bar = Math.max(1, level * height);
      ctx.rect(x, (height - bar) / 2, 1, bar);
    }
    ctx.fill();
  });
}

/** Index of the first beat at or after `seconds`. */
export function firstBeatFrom(beats: readonly number[], seconds: number): number {
  let low = 0;
  let high = beats.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((beats[middle] ?? 0) < seconds) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Beats as faint lines, the first of each bar bright with a tab at the top and bottom. */
export function drawGrid(
  ctx: CanvasRenderingContext2D,
  tempo: TrackTempo,
  view: ScrollView,
  dpr: number,
): void {
  const { width, height, centreSeconds, secondsPerPixel } = view;
  const left = centreSeconds - (width / 2) * secondsPerPixel;
  const right = left + width * secondsPerPixel;
  const line = Math.max(1, Math.round(dpr));
  const tab = 3 * line;
  for (let n = firstBeatFrom(tempo.beats, left); n < tempo.beats.length; n += 1) {
    const beat = tempo.beats[n] ?? 0;
    if (beat > right) break;
    const x = (beat - left) / secondsPerPixel - line / 2;
    const bar = (n - tempo.firstBar) % 4 === 0;
    ctx.fillStyle = bar ? '#ffffffb8' : '#ffffff4d';
    ctx.fillRect(x, 0, line, height);
    if (bar) {
      ctx.fillRect(x - tab, 0, tab * 2 + line, tab);
      ctx.fillRect(x - tab, height - tab, tab * 2 + line, tab);
    }
  }
}

/** A stretch of track around the playhead. */
export interface ScrollView {
  width: number;
  height: number;
  centreSeconds: number;
  secondsPerPixel: number;
}

const TILE_WIDTH = 512;
/** Each tile repeats the first column of the next, or a faint seam would show between pixels. */
const TILE_COLUMNS = TILE_WIDTH + 1;
/** Enough for the widest screen twice over; old tiles make room for new ones. */
const MAX_TILES = 24;

interface Tile {
  canvas: OffscreenCanvas;
  /** Bins the track had when this was drawn. */
  drawnBins: number;
}

/**
 * A waveform that scrolls. It is drawn once in tiles fixed to the track and then only moved, so a
 * frame costs a few image copies and the shape never shimmers as it slides by.
 */
export class ScrollingTiles {
  private tiles = new Map<number, Tile>();
  private key = '';

  draw(
    ctx: CanvasRenderingContext2D,
    bins: WaveformBins,
    view: ScrollView,
    colors: BandColors,
    trackId: number,
  ): void {
    const { width, height, centreSeconds, secondsPerPixel } = view;
    const key = [trackId, height, secondsPerPixel, ...colors].join(' ');
    if (key !== this.key) {
      this.key = key;
      this.tiles.clear();
    }
    const left = centreSeconds / secondsPerPixel - width / 2;
    const last = Math.floor((left + width) / TILE_WIDTH);
    for (let n = Math.max(0, Math.floor(left / TILE_WIDTH)); n <= last; n += 1) {
      const tile = this.tile(n, bins, height, secondsPerPixel, colors);
      if (tile) ctx.drawImage(tile.canvas, n * TILE_WIDTH - left, 0);
    }
  }

  private tile(
    n: number,
    bins: WaveformBins,
    height: number,
    secondsPerPixel: number,
    colors: BandColors,
  ): Tile | null {
    const binsPerPixel = secondsPerPixel * BINS_PER_SECOND;
    const firstBin = n * TILE_WIDTH * binsPerPixel;
    if (firstBin >= bins.count) return null;
    let tile = this.tiles.get(n);
    // One bin more than the tile covers, because a close-up blends into the next.
    const end = firstBin + TILE_COLUMNS * binsPerPixel + 1;
    if (tile && (tile.drawnBins >= end || tile.drawnBins === bins.count)) return tile;
    const canvas = tile?.canvas ?? new OffscreenCanvas(TILE_COLUMNS, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    drawColumns(ctx, bins, { width: TILE_COLUMNS, height, firstBin, binsPerPixel }, colors);
    tile = { canvas, drawnBins: bins.count };
    this.tiles.delete(n);
    this.tiles.set(n, tile);
    if (this.tiles.size > MAX_TILES) {
      const oldest = this.tiles.keys().next().value;
      if (oldest !== undefined) this.tiles.delete(oldest);
    }
    return tile;
  }
}
