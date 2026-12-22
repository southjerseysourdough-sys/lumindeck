import { ARM, DECK, GROOVE, PLATTER } from './geometry';

/**
 * Painters for the turntable. Each one draws a layer once into its own bitmap; the render loop
 * only places and turns the bitmaps. Light comes from the upper left and never moves: shading
 * lives in the still layers, and only marks that belong to a moving part turn with it.
 */

export type Layer = HTMLCanvasElement;
type Ctx = CanvasRenderingContext2D;

const TAU = Math.PI * 2;
/** Direction the light comes from, as a canvas angle. */
const LIGHT = (-135 * Math.PI) / 180;

export interface LabelArt {
  /** Printed ink colour of the label. */
  ink: string;
  letter: string;
  title: string;
  brand: string;
}

/** Small seeded generator, so textures look the same on every start. */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A bitmap of `width` x `height` design units at `k` device pixels per unit. */
function layer(width: number, height: number, k: number, draw: (ctx: Ctx) => void): Layer {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(width * k));
  canvas.height = Math.max(1, Math.ceil(height * k));
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.scale(k, k);
    draw(ctx);
  }
  return canvas;
}

/** A square bitmap centred on the spindle. */
function disc(radius: number, k: number, draw: (ctx: Ctx) => void): Layer {
  return layer(radius * 2, radius * 2, k, (ctx) => {
    ctx.translate(radius, radius);
    draw(ctx);
  });
}

function circle(ctx: Ctx, r: number, x = 0, y = 0) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
}

function conic(ctx: Ctx, from: number, stops: readonly (readonly [number, string])[]) {
  const gradient = ctx.createConicGradient(from, 0, 0);
  for (const [at, color] of stops) gradient.addColorStop(at, color);
  return gradient;
}

function linear(
  ctx: Ctx,
  [x0, y0, x1, y1]: readonly [number, number, number, number],
  stops: readonly (readonly [number, string])[],
) {
  const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [at, color] of stops) gradient.addColorStop(at, color);
  return gradient;
}

function radial(
  ctx: Ctx,
  x: number,
  y: number,
  r0: number,
  r1: number,
  stops: readonly (readonly [number, string])[],
) {
  const gradient = ctx.createRadialGradient(x, y, r0, x, y, r1);
  for (const [at, color] of stops) gradient.addColorStop(at, color);
  return gradient;
}

/** Fine per-pixel grain over what is already drawn, keeping its outline. */
function grain(ctx: Ctx, strength: number, seed: number) {
  const { width, height } = ctx.canvas;
  const noise = document.createElement('canvas');
  noise.width = width;
  noise.height = height;
  const noiseCtx = noise.getContext('2d');
  if (!noiseCtx) return;
  const next = random(seed);
  const image = noiseCtx.createImageData(width, height);
  for (let i = 0; i < image.data.length; i += 4) {
    const v = next();
    const shade = v > 0.5 ? 255 : 0;
    image.data[i] = shade;
    image.data[i + 1] = shade;
    image.data[i + 2] = shade;
    image.data[i + 3] = Math.abs(v - 0.5) * 2 * strength * 255;
  }
  noiseCtx.putImageData(image, 0, 0);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-atop';
  ctx.drawImage(noise, 0, 0);
  ctx.restore();
}

const METAL = [
  [0, '#8f8c87'],
  [0.07, '#dedad3'],
  [0.15, '#87847f'],
  [0.27, '#4b4946'],
  [0.38, '#8d8a85'],
  [0.5, '#c4c0b9'],
  [0.6, '#76736f'],
  [0.76, '#3e3c3a'],
  [0.9, '#807d78'],
  [1, '#8f8c87'],
] as const;

/** Still parts on the plinth: the platter's shadow and metal, the lamp housing, the arm base. */
function paintBase(k: number): Layer {
  return layer(DECK.width, DECK.height, k, (ctx) => {
    ctx.save();
    ctx.translate(PLATTER.x, PLATTER.y);
    // Contact shadow, then a longer soft one away from the light.
    for (const [offset, blur, alpha] of [
      [2, 5, 0.85],
      [8, 16, 0.6],
    ] as const) {
      ctx.save();
      ctx.shadowColor = `rgba(0,0,0,${String(alpha)})`;
      ctx.shadowBlur = blur * k;
      ctx.shadowOffsetX = offset * 0.7 * k;
      ctx.shadowOffsetY = offset * k;
      circle(ctx, PLATTER.rim);
      ctx.fillStyle = '#111';
      ctx.fill();
      ctx.restore();
    }
    circle(ctx, PLATTER.rim);
    ctx.fillStyle = conic(ctx, LIGHT - 0.45, METAL);
    ctx.fill();
    // Turning marks left by the lathe.
    const next = random(11);
    for (let r = PLATTER.record - 2; r < PLATTER.rim - 0.5; r += 0.55) {
      circle(ctx, r);
      ctx.lineWidth = 0.4;
      ctx.strokeStyle =
        next() > 0.5
          ? `rgba(255,255,255,${(next() * 0.13).toFixed(3)})`
          : `rgba(0,0,0,${(next() * 0.2).toFixed(3)})`;
      ctx.stroke();
    }
    // The dot band sits in a shallow darker channel; the outer edge is bevelled.
    circle(ctx, 155.2);
    ctx.lineWidth = 10.6;
    ctx.strokeStyle = 'rgba(16,15,14,0.72)';
    ctx.stroke();
    circle(ctx, PLATTER.rim - 0.6);
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = linear(
      ctx,
      [-120, -120, 120, 120],
      [
        [0, 'rgba(255,250,240,0.85)'],
        [0.5, 'rgba(120,116,110,0.4)'],
        [1, 'rgba(0,0,0,0.75)'],
      ],
    );
    ctx.stroke();
    ctx.restore();

    paintLamp(ctx);
    paintArmBase(ctx, k);
  });
}

const LAMP = { x: 30, y: 271 } as const;

function paintLamp(ctx: Ctx) {
  ctx.save();
  ctx.translate(LAMP.x, LAMP.y);
  ctx.shadowColor = 'rgba(0,0,0,0.7)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetX = 2;
  ctx.shadowOffsetY = 3;
  circle(ctx, 10.5);
  ctx.fillStyle = conic(ctx, LIGHT - 0.45, METAL);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  circle(ctx, 8.6);
  ctx.fillStyle = radial(ctx, -2, -2, 0, 10, [
    [0, '#3a3835'],
    [1, '#151412'],
  ]);
  ctx.fill();
  // Window facing the platter.
  const toPlatter = Math.atan2(PLATTER.y - LAMP.y, PLATTER.x - LAMP.x);
  ctx.rotate(toPlatter);
  ctx.beginPath();
  ctx.roundRect(3.2, -3.6, 4.6, 7.2, 1.4);
  ctx.fillStyle = '#3b1c10';
  ctx.fill();
  ctx.restore();
}

function paintArmBase(ctx: Ctx, k: number) {
  ctx.save();
  ctx.translate(ARM.x, ARM.y);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.75)';
  ctx.shadowBlur = 9 * k;
  ctx.shadowOffsetX = 3 * k;
  ctx.shadowOffsetY = 5 * k;
  circle(ctx, 35);
  ctx.fillStyle = '#1c1b19';
  ctx.fill();
  ctx.restore();
  circle(ctx, 35);
  ctx.fillStyle = conic(ctx, LIGHT - 0.45, METAL);
  ctx.fill();
  circle(ctx, 33.4);
  ctx.fillStyle = linear(
    ctx,
    [-24, -24, 24, 24],
    [
      [0, '#3c3a37'],
      [1, '#191816'],
    ],
  );
  ctx.fill();
  // Height ring with fine graduations.
  for (let i = 0; i < 72; i += 1) {
    ctx.save();
    ctx.rotate((i / 72) * TAU);
    ctx.fillStyle = `rgba(235,228,216,${i % 6 === 0 ? '0.6' : '0.24'})`;
    ctx.fillRect(28.6, -0.25, i % 6 === 0 ? 3.6 : 2.4, 0.5);
    ctx.restore();
  }
  circle(ctx, 25);
  ctx.fillStyle = conic(ctx, LIGHT - 0.45, METAL);
  ctx.fill();
  circle(ctx, 23.6);
  ctx.fillStyle = conic(ctx, LIGHT - 0.45, [
    [0, '#4b4844'],
    [0.08, '#77736d'],
    [0.2, '#3a3835'],
    [0.5, '#5a5752'],
    [0.75, '#24231f'],
    [1, '#4b4844'],
  ]);
  ctx.fill();
  ctx.restore();

  // Arm rest: a post with an open clip, under the bend of the parked arm.
  const along = 128;
  const aside = 17;
  ctx.save();
  ctx.translate(ARM.x, ARM.y);
  ctx.rotate(ARM.parked);
  ctx.translate(along, -aside);
  ctx.shadowColor = 'rgba(0,0,0,0.7)';
  ctx.shadowBlur = 5 * k;
  ctx.shadowOffsetX = 2 * k;
  ctx.shadowOffsetY = 3 * k;
  ctx.beginPath();
  ctx.roundRect(-5.5, -10, 11, 20, 3);
  ctx.fillStyle = linear(
    ctx,
    [0, 10, 0, -10],
    [
      [0, '#5a5751'],
      [0.3, '#34322e'],
      [1, '#191815'],
    ],
  );
  ctx.fill();
  ctx.restore();
}

/** Strobe dots on the rim. They belong to the platter, so they turn with the motor. */
function paintDots(k: number): Layer {
  return disc(PLATTER.rim, k, (ctx) => {
    for (const [radius, count, size] of [
      [157.4, 150, 1.55],
      [152.4, 111, 1.15],
    ] as const) {
      for (let i = 0; i < count; i += 1) {
        const a = (i / count) * TAU;
        circle(ctx, size, Math.cos(a) * radius, Math.sin(a) * radius);
        ctx.fillStyle = '#c9c4bb';
        ctx.fill();
      }
    }
  });
}

/** Felt slipmat, seen when the deck is empty. */
function paintSlipmat(k: number, art: LabelArt): Layer {
  return disc(PLATTER.record, k, (ctx) => {
    circle(ctx, PLATTER.record - 0.5);
    ctx.fillStyle = radial(ctx, -50, -60, 10, 230, [
      [0, '#2a2723'],
      [1, '#131210'],
    ]);
    ctx.fill();
    grain(ctx, 0.16, 5);
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = art.ink;
    ctx.lineWidth = 1.4;
    circle(ctx, 128);
    ctx.stroke();
    ctx.globalAlpha = 0.75;
    ctx.fillStyle = art.ink;
    arcText(ctx, art.brand.toUpperCase(), 104, 17, 5, 'top');
    ctx.globalAlpha = 1;
    paintSpindle(ctx, k);
  });
}

const GAPS = [
  [122, 1.5],
  [101.5, 1.3],
  [80, 1.5],
] as const;

function inGap(r: number): boolean {
  if (r > GROOVE.outer || r < GROOVE.inner) return true;
  return GAPS.some(([at, width]) => Math.abs(r - at) < width / 2);
}

/** The vinyl itself. Grooves are circles, so they look the same at every angle and stay still. */
function paintVinyl(k: number): Layer {
  return disc(PLATTER.record + 6, k, (ctx) => {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.8)';
    ctx.shadowBlur = 3 * k;
    ctx.shadowOffsetX = 1 * k;
    ctx.shadowOffsetY = 1.6 * k;
    circle(ctx, PLATTER.record);
    ctx.fillStyle = '#0b0b0c';
    ctx.fill();
    ctx.restore();
    const next = random(3);
    const step = Math.max(0.42, 1 / k);
    let loudness = 0.5;
    for (let r = PLATTER.label; r < PLATTER.record - 0.8; r += step) {
      circle(ctx, r);
      ctx.lineWidth = step * 0.9;
      if (inGap(r)) {
        ctx.strokeStyle = 'rgba(255,250,242,0.05)';
      } else {
        // Loud passages cut wider grooves, which reads as slow bands across the record.
        loudness = Math.min(1, Math.max(0, loudness + (next() - 0.5) * 0.22));
        const v = 0.012 + next() * 0.055 * (0.5 + loudness);
        ctx.strokeStyle = `rgba(255,248,238,${v.toFixed(3)})`;
      }
      ctx.stroke();
    }
    // Run-out groove spiralling to the label.
    ctx.beginPath();
    for (let a = 0; a < TAU * 2; a += 0.05) {
      const r = GROOVE.inner - (a / (TAU * 2)) * 8;
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.lineWidth = 0.45;
    ctx.strokeStyle = 'rgba(255,248,238,0.13)';
    ctx.stroke();
    // Raised outer lip catches the light on one side.
    circle(ctx, PLATTER.record - 0.7);
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = conic(ctx, LIGHT, [
      [0, 'rgba(255,248,236,0.6)'],
      [0.16, 'rgba(255,248,236,0.08)'],
      [0.5, 'rgba(255,248,236,0.26)'],
      [0.7, 'rgba(255,248,236,0.03)'],
      [1, 'rgba(255,248,236,0.6)'],
    ]);
    ctx.stroke();
  });
}

/** Splits text into the characters a reader sees, keeping accents attached. */
function characters(text: string): string[] {
  return Array.from(new Intl.Segmenter().segment(text), (part) => part.segment);
}

function arcText(
  ctx: Ctx,
  text: string,
  radius: number,
  size: number,
  spacing: number,
  side: 'top' | 'bottom',
) {
  ctx.font = `600 ${String(size)}px 'Segoe UI Variable Text', 'Segoe UI', sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const glyphs = characters(text);
  const widths = glyphs.map((g) => (ctx.measureText(g).width + spacing) / radius);
  const total = widths.reduce((sum, w) => sum + w, 0);
  const sign = side === 'top' ? 1 : -1;
  let a = -total / 2;
  glyphs.forEach((glyph, i) => {
    const w = widths[i] ?? 0;
    ctx.save();
    ctx.rotate(sign * (a + w / 2));
    ctx.fillText(glyph, 0, -sign * radius);
    ctx.restore();
    a += w;
  });
}

/** Shortens text to what fits around `sweep` radians of the label. */
function fitArc(ctx: Ctx, text: string, radius: number, spacing: number, sweep: number): string {
  const width = (s: string) =>
    characters(s).reduce((sum, g) => sum + ctx.measureText(g).width + spacing, 0);
  if (width(text) <= radius * sweep) return text;
  const glyphs = characters(text);
  while (glyphs.length > 1 && width(`${glyphs.join('')}…`) > radius * sweep) glyphs.pop();
  return `${glyphs.join('').trimEnd()}…`;
}

/** Everything on the record that shows its rotation: label print, marker tape, surface wear. */
function paintRecordMarks(k: number, art: LabelArt): Layer {
  return disc(PLATTER.record, k, (ctx) => {
    const next = random(29);
    // Slight unevenness in the surface, so the vinyl itself is seen to turn.
    const wear: [number, string][] = [];
    for (let i = 0; i < 16; i += 1) {
      wear.push([i / 16, `rgba(255,246,232,${(next() * 0.05).toFixed(3)})`]);
    }
    wear.push([1, wear[0]?.[1] ?? 'transparent']);
    circle(ctx, PLATTER.record - 2);
    ctx.fillStyle = conic(ctx, 0, wear);
    ctx.fill();
    for (let i = 0; i < 34; i += 1) {
      const a = next() * TAU;
      ctx.beginPath();
      ctx.arc(0, 0, GROOVE.inner + next() * 82, a, a + 0.04 + next() * 0.3);
      ctx.lineWidth = 0.35;
      ctx.strokeStyle = `rgba(255,250,240,${(0.05 + next() * 0.12).toFixed(3)})`;
      ctx.stroke();
    }

    // Marker tape: the position mark, as DJs put on real records.
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 1.5 * k;
    ctx.beginPath();
    ctx.roundRect(-3.6, -139, 7.2, 52, 0.8);
    ctx.fillStyle = '#e9e3d7';
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = art.ink;
    ctx.fillRect(-3.6, -139, 7.2, 7);

    // Paper label.
    circle(ctx, PLATTER.label);
    ctx.fillStyle = art.ink;
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(20,12,4,0.88)';
    ctx.fillRect(-PLATTER.label, 9, PLATTER.label * 2, PLATTER.label);
    ctx.restore();
    ctx.fillStyle = '#1a1006';
    ctx.font = "600 6.4px 'Segoe UI Variable Text', 'Segoe UI', sans-serif";
    arcText(ctx, fitArc(ctx, art.title, 40.5, 0.35, 2.7), 40.5, 6.4, 0.35, 'top');
    ctx.font = "800 21px 'Segoe UI Variable Display', 'Segoe UI', sans-serif";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(art.letter, 0, -11);
    ctx.fillStyle = art.ink;
    arcText(ctx, art.brand.toUpperCase(), 40.5, 6, 1.5, 'bottom');
    ctx.font = "600 5.4px 'Segoe UI Variable Text', 'Segoe UI', sans-serif";
    ctx.fillText('33⅓ RPM', 0, 22);
    circle(ctx, 14.5);
    ctx.lineWidth = 0.35;
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.stroke();
  });
}

/** Fixed reflections over the turning record, and the spindle through its centre. */
function paintSheen(k: number): Layer {
  return disc(PLATTER.record, k, (ctx) => {
    // Circular grooves reflect a lamp as two opposite wedges along the light's direction.
    circle(ctx, PLATTER.record - 1.4);
    ctx.fillStyle = conic(ctx, LIGHT, [
      [0, 'rgba(255,240,218,0.42)'],
      [0.025, 'rgba(255,240,218,0.3)'],
      [0.07, 'rgba(255,240,218,0.07)'],
      [0.12, 'rgba(255,240,218,0)'],
      [0.2, 'rgba(190,212,255,0)'],
      [0.235, 'rgba(190,212,255,0.09)'],
      [0.27, 'rgba(190,212,255,0)'],
      [0.41, 'rgba(255,240,218,0)'],
      [0.46, 'rgba(255,240,218,0.1)'],
      [0.5, 'rgba(255,240,218,0.27)'],
      [0.54, 'rgba(255,240,218,0.08)'],
      [0.6, 'rgba(255,240,218,0)'],
      [0.71, 'rgba(190,212,255,0)'],
      [0.745, 'rgba(190,212,255,0.07)'],
      [0.78, 'rgba(190,212,255,0)'],
      [0.89, 'rgba(255,240,218,0)'],
      [0.94, 'rgba(255,240,218,0.08)'],
      [0.98, 'rgba(255,240,218,0.31)'],
      [1, 'rgba(255,240,218,0.42)'],
    ]);
    ctx.fill();
    // Grooves break the reflection into fine lines; it fades toward the label and the edge.
    ctx.globalCompositeOperation = 'destination-out';
    const next = random(17);
    const step = Math.max(0.42, 1 / k);
    for (let r = PLATTER.label; r < PLATTER.record; r += step) {
      circle(ctx, r);
      ctx.lineWidth = step;
      ctx.strokeStyle = `rgba(0,0,0,${(inGap(r) ? 0.72 : next() * 0.6).toFixed(3)})`;
      ctx.stroke();
    }
    circle(ctx, PLATTER.record);
    ctx.fillStyle = radial(ctx, 0, 0, PLATTER.label, PLATTER.record, [
      [0, 'rgba(0,0,0,0.5)'],
      [0.3, 'rgba(0,0,0,0)'],
      [0.8, 'rgba(0,0,0,0)'],
      [1, 'rgba(0,0,0,0.45)'],
    ]);
    ctx.fill();
    // The paper label is matte: replace the vinyl reflection with a soft falloff.
    circle(ctx, PLATTER.label);
    ctx.fillStyle = '#000';
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
    circle(ctx, PLATTER.label);
    ctx.fillStyle = linear(
      ctx,
      [-35, -35, 35, 35],
      [
        [0, 'rgba(255,246,230,0.2)'],
        [0.45, 'rgba(255,246,230,0)'],
        [1, 'rgba(0,0,0,0.34)'],
      ],
    );
    ctx.fill();
    circle(ctx, PLATTER.label);
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.stroke();
    paintSpindle(ctx, k);
  });
}

function paintSpindle(ctx: Ctx, k: number) {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.75)';
  ctx.shadowBlur = 3 * k;
  ctx.shadowOffsetX = 2.4 * k;
  ctx.shadowOffsetY = 3.2 * k;
  circle(ctx, PLATTER.spindle);
  ctx.fillStyle = radial(ctx, -1.2, -1.3, 0, PLATTER.spindle * 1.5, [
    [0, '#ffffff'],
    [0.35, '#c9c6c0'],
    [0.8, '#5f5c58'],
    [1, '#33312f'],
  ]);
  ctx.fill();
  ctx.restore();
}

/** Lamp glow on the rim and in the lamp window, shown while the motor runs. */
function paintStrobe(k: number): Layer {
  return layer(DECK.width, DECK.height, k, (ctx) => {
    ctx.save();
    ctx.beginPath();
    ctx.arc(PLATTER.x, PLATTER.y, PLATTER.rim, 0, TAU);
    ctx.arc(PLATTER.x, PLATTER.y, PLATTER.record + 1, 0, TAU, true);
    ctx.clip();
    ctx.fillStyle = radial(ctx, LAMP.x + 8, LAMP.y - 5, 0, 92, [
      [0, 'rgba(255,120,48,0.95)'],
      [0.25, 'rgba(255,100,40,0.5)'],
      [1, 'rgba(255,90,30,0)'],
    ]);
    ctx.fillRect(0, 0, DECK.width, DECK.height);
    ctx.restore();
    ctx.translate(LAMP.x, LAMP.y);
    ctx.rotate(Math.atan2(PLATTER.y - LAMP.y, PLATTER.x - LAMP.x));
    ctx.shadowColor = '#ff7a35';
    ctx.shadowBlur = 8 * k;
    ctx.beginPath();
    ctx.roundRect(3.2, -3.6, 4.6, 7.2, 1.4);
    ctx.fillStyle = '#ffb27a';
    ctx.fill();
  });
}

/** Space around the pivot in the arm bitmap: behind it, in front of it, and to each side. */
const ARM_BOX = { back: 62, front: 262, side: 46 } as const;
const SHELL_ANGLE = (22 * Math.PI) / 180;
const SHELL_LENGTH = 38;

/**
 * The tonearm, lying along +x with the pivot at the origin and the stylus at `ARM.length`. In
 * use it always points down and left, so its +y side faces the light at every angle it reaches.
 */
function paintArm(k: number, accent: string): Layer {
  return layer(ARM_BOX.back + ARM_BOX.front, ARM_BOX.side * 2, k, (ctx) => {
    ctx.translate(ARM_BOX.back, ARM_BOX.side);
    const endX = ARM.length - SHELL_LENGTH * Math.cos(SHELL_ANGLE);
    const endY = -SHELL_LENGTH * Math.sin(SHELL_ANGLE);
    const tube = (dy: number) => {
      ctx.beginPath();
      ctx.moveTo(-20, dy);
      ctx.lineTo(48, dy);
      ctx.bezierCurveTo(
        108,
        dy,
        endX - 62,
        endY - 62 * Math.tan(SHELL_ANGLE) + dy,
        endX + 2,
        endY + dy,
      );
    };
    // Chrome: a dark outline, a grey body, a dark horizon line and a bright strip.
    for (const [dy, width, color] of [
      [0, 7.4, '#1d1d1f'],
      [0.1, 6.4, '#6d6e72'],
      [0.9, 4.4, '#a9abaf'],
      [-0.9, 1.5, '#2a2b2f'],
      [-2.3, 0.9, '#85878c'],
      [1.5, 1.7, '#ffffff'],
    ] as const) {
      tube(dy);
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
    }

    const cylinder = (x: number, w: number, half: number, dark = false) => {
      ctx.beginPath();
      ctx.roundRect(x, -half, w, half * 2, 1.6);
      ctx.fillStyle = linear(
        ctx,
        [0, half, 0, -half],
        dark
          ? [
              [0, '#1a1917'],
              [0.2, '#77736c'],
              [0.34, '#48453f'],
              [0.7, '#1e1d1a'],
              [1, '#0d0c0b'],
            ]
          : [
              [0, '#4c4b4a'],
              [0.18, '#f6f4ef'],
              [0.34, '#a6a4a0'],
              [0.62, '#4c4b4a'],
              [0.82, '#7b7976'],
              [1, '#232221'],
            ],
      );
      ctx.fill();
    };

    // Counterweight with a knurled grip and a scale ring.
    cylinder(-56, 5, 11);
    cylinder(-51, 24, 15, true);
    for (let x = -49.5; x < -31; x += 1.5) {
      ctx.fillStyle = 'rgba(0,0,0,0.42)';
      ctx.fillRect(x, -15, 0.6, 30);
    }
    cylinder(-27, 6, 13);

    // Bearing housing over the pivot.
    ctx.beginPath();
    ctx.roundRect(-15, -14, 32, 28, 5);
    ctx.fillStyle = linear(
      ctx,
      [0, 14, 0, -14],
      [
        [0, '#8b8780'],
        [0.12, '#5b5852'],
        [0.6, '#33312d'],
        [1, '#171614'],
      ],
    );
    ctx.fill();
    ctx.lineWidth = 0.6;
    ctx.strokeStyle = 'rgba(255,248,236,0.22)';
    ctx.stroke();
    circle(ctx, 7.4);
    ctx.fillStyle = conic(ctx, LIGHT - ARM.parked - 0.45, METAL);
    ctx.fill();
    circle(ctx, 2.4);
    ctx.fillStyle = '#1b1a18';
    ctx.fill();
    cylinder(17, 9, 6);

    // Headshell, turned in toward the groove, with collar, finger lift and cartridge.
    ctx.translate(endX, endY);
    ctx.rotate(SHELL_ANGLE);
    cylinder(-5, 9, 5.4);
    ctx.beginPath();
    ctx.moveTo(26, -7);
    ctx.quadraticCurveTo(31, -17, 40, -17.5);
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#55534f';
    ctx.stroke();
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = '#d9d6d0';
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(4, -5);
    ctx.lineTo(12, -8.6);
    ctx.lineTo(40, -8.6);
    ctx.quadraticCurveTo(43, -8.6, 43, -5.6);
    ctx.lineTo(43, 5.6);
    ctx.quadraticCurveTo(43, 8.6, 40, 8.6);
    ctx.lineTo(12, 8.6);
    ctx.lineTo(4, 5);
    ctx.closePath();
    ctx.fillStyle = linear(
      ctx,
      [0, 9, 0, -9],
      [
        [0, '#7d7972'],
        [0.12, '#45423d'],
        [0.7, '#24221f'],
        [1, '#121110'],
      ],
    );
    ctx.fill();
    ctx.lineWidth = 0.5;
    ctx.strokeStyle = 'rgba(255,248,236,0.28)';
    ctx.stroke();
    for (const y of [-4.6, 4.6]) {
      circle(ctx, 1.9, 21, y);
      ctx.fillStyle = '#b9b5ae';
      ctx.fill();
      ctx.fillStyle = '#2a2825';
      ctx.fillRect(19.4, y - 0.35, 3.2, 0.7);
    }
    ctx.fillStyle = accent;
    ctx.fillRect(SHELL_LENGTH - 0.6, -5, 1.6, 10);
  });
}

/** The arm's outline as a soft shadow. */
function paintArmShadow(k: number, arm: Layer): Layer {
  const canvas = document.createElement('canvas');
  canvas.width = arm.width;
  canvas.height = arm.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.filter = `blur(${(2.6 * k).toFixed(1)}px)`;
  ctx.drawImage(arm, 0, 0);
  ctx.filter = 'none';
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = 'rgba(0,0,0,0.62)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}

export interface TurntableLayers {
  k: number;
  accent: string;
  base: Layer;
  dots: Layer;
  slipmat: Layer;
  vinyl: Layer;
  marks: Layer;
  sheen: Layer;
  strobe: Layer;
  arm: Layer;
  armShadow: Layer;
}

export function paintTurntable(k: number, art: LabelArt): TurntableLayers {
  const arm = paintArm(k, art.ink);
  return {
    k,
    accent: art.ink,
    base: paintBase(k),
    dots: paintDots(k),
    slipmat: paintSlipmat(k, art),
    vinyl: paintVinyl(k),
    marks: paintRecordMarks(k, art),
    sheen: paintSheen(k),
    strobe: paintStrobe(k),
    arm,
    armShadow: paintArmShadow(k, arm),
  };
}

export interface TurntablePose {
  loaded: boolean;
  /** The motor is on. */
  running: boolean;
  held: boolean;
  /** Something changes the speed for a moment. */
  nudged: boolean;
  recordAngle: number;
  motorAngle: number;
  armAngle: number;
}

/** Draws one frame by placing the prepared bitmaps. Allocates nothing. */
export function drawTurntable(ctx: Ctx, layers: TurntableLayers, pose: TurntablePose): void {
  const { k } = layers;
  const cx = PLATTER.x * k;
  const cy = PLATTER.y * k;
  const spin = (bitmap: Layer, angle: number) => {
    ctx.setTransform(1, 0, 0, 1, cx, cy);
    ctx.rotate(angle);
    ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
  };
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.drawImage(layers.base, 0, 0);
  spin(layers.dots, pose.motorAngle);
  if (pose.running) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'overlay';
    ctx.drawImage(layers.strobe, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.5;
    ctx.drawImage(layers.strobe, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
  if (pose.loaded) {
    spin(layers.vinyl, 0);
    spin(layers.marks, pose.recordAngle);
    spin(layers.sheen, 0);
  } else {
    spin(layers.slipmat, pose.motorAngle);
  }
  if (pose.held || pose.nudged) {
    ctx.setTransform(k, 0, 0, k, cx, cy);
    ctx.beginPath();
    ctx.arc(0, 0, (pose.held ? PLATTER.record : PLATTER.rim) - 0.5, 0, TAU);
    ctx.lineWidth = 2;
    ctx.strokeStyle = layers.accent;
    ctx.stroke();
  }
  for (const [bitmap, dx, dy] of [
    [layers.armShadow, 5, 8],
    [layers.arm, 0, 0],
  ] as const) {
    ctx.setTransform(1, 0, 0, 1, (ARM.x + dx) * k, (ARM.y + dy) * k);
    ctx.rotate(pose.armAngle);
    ctx.drawImage(bitmap, -ARM_BOX.back * k, -ARM_BOX.side * k);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
