/**
 * The geometry, timing and colour arithmetic behind MeroAI's mark (ADR-086, ADR-106): the
 * Meroidea logo breaks into dots of its own colours, the dots write the word "meroAI", the word
 * resolves into type, and it all goes back again. Pure, so it is tested without a canvas.
 */

export type Rgb = { r: number; g: number; b: number };
export type Point2 = { x: number; y: number };
export type ColourPoint = Point2 & { colour: Rgb };

/** "#4b49ac" or "rgb(75, 73, 172)" (what a canvas reports back) as numbers; null otherwise. */
export function parseRgb(value: string): Rgb | null {
  const hex = /^#([0-9a-f]{6})$/i.exec(value.trim());
  if (hex?.[1]) {
    const number = Number.parseInt(hex[1], 16);
    return { r: (number >> 16) & 255, g: (number >> 8) & 255, b: number & 255 };
  }
  const rgb = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(value.trim());
  return rgb ? { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) } : null;
}

/** `a` blended towards `b` by `amount` (0 = all a, 1 = all b). */
export function mix(a: Rgb, b: Rgb, amount: number): Rgb {
  const t = Math.min(1, Math.max(0, amount));
  return {
    r: Math.round(a.r + (b.r - a.r) * t),
    g: Math.round(a.g + (b.g - a.g) * t),
    b: Math.round(a.b + (b.b - a.b) * t),
  };
}

export const rgba = (color: Rgb, alpha: number) =>
  `rgba(${color.r}, ${color.g}, ${color.b}, ${Math.min(1, Math.max(0, alpha))})`;

/** The mean of some colours, rounded; black for none. */
export function averageColour(colours: readonly Rgb[]): Rgb {
  if (colours.length === 0) return { r: 0, g: 0, b: 0 };
  const sum = colours.reduce(
    (total, c) => ({ r: total.r + c.r, g: total.g + c.g, b: total.b + c.b }),
    {
      r: 0,
      g: 0,
      b: 0,
    },
  );
  return {
    r: Math.round(sum.r / colours.length),
    g: Math.round(sum.g / colours.length),
    b: Math.round(sum.b / colours.length),
  };
}

/** A small seeded generator, so the same picture always gives the same dots. */
function seeded(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4_294_967_296;
  };
}

type Mask = { width: number; height: number; data: ArrayLike<number> };

/**
 * `count` opaque pixels of a mask, as points centred and scaled so x runs from -1 to 1 across
 * the mask's width (y on the same scale), each with the pixel it came from. Picked in a scattered
 * but repeatable order, so the dots fill the shape evenly instead of in rows; when the shape has
 * fewer pixels than dots, pixels repeat with a little jitter. Sorted left to right.
 */
function pickInked(mask: Mask, count: number): (Point2 & { pixel: number })[] {
  const half = mask.width / 2;
  const inked: (Point2 & { pixel: number })[] = [];
  for (let y = 0; y < mask.height; y += 1) {
    for (let x = 0; x < mask.width; x += 1) {
      const pixel = y * mask.width + x;
      if ((mask.data[pixel * 4 + 3] ?? 0) >= 128) {
        inked.push({ x: (x + 0.5 - half) / half, y: (y + 0.5 - mask.height / 2) / half, pixel });
      }
    }
  }
  if (inked.length === 0 || count <= 0) return [];
  const random = seeded(inked.length * 31 + count);
  for (let index = inked.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [inked[index], inked[swap]] = [inked[swap]!, inked[index]!];
  }
  const jitter = 0.6 / half;
  const points = Array.from({ length: count }, (_, index) => {
    const point = inked[index % inked.length]!;
    return index < inked.length
      ? point
      : {
          x: point.x + (random() - 0.5) * jitter,
          y: point.y + (random() - 0.5) * jitter,
          pixel: point.pixel,
        };
  });
  return points.sort((a, b) => a.x - b.x || a.y - b.y);
}

/** `count` points inside the opaque pixels of a mask (text drawn on a canvas). See pickInked. */
export function sampleMask(mask: Mask, count: number): Point2[] {
  return pickInked(mask, count).map(({ x, y }) => ({ x, y }));
}

/**
 * `count` points inside a picture's opaque pixels, each carrying that pixel's own colour: the
 * logo turned into dots without changing a single colour.
 */
export function samplePixels(mask: Mask, count: number): ColourPoint[] {
  return pickInked(mask, count).map(({ x, y, pixel }) => ({
    x,
    y,
    colour: {
      r: mask.data[pixel * 4] ?? 0,
      g: mask.data[pixel * 4 + 1] ?? 0,
      b: mask.data[pixel * 4 + 2] ?? 0,
    },
  }));
}

/**
 * Which `to` point each `from` point flies to (a permutation of indexes). Both sets are cut into
 * the same number of columns by rank across x, and matched top to bottom within each column. So
 * the left of the logo writes the left of the word, and its upper ribbon (violet) lands in the
 * upper part of the letters while the lower ribbon (blue) lands below: the word keeps the logo's
 * colours in the logo's arrangement.
 */
export function pairByColumns(
  from: readonly Point2[],
  to: readonly Point2[],
  columns = Math.max(3, Math.round(Math.sqrt(from.length) / 1.5)),
): number[] {
  const n = Math.min(from.length, to.length);
  const byX = (points: readonly Point2[]) =>
    Array.from({ length: n }, (_, index) => index).sort(
      (a, b) => points[a]!.x - points[b]!.x || points[a]!.y - points[b]!.y,
    );
  const fromOrder = byX(from);
  const toOrder = byX(to);
  const slot = new Array<number>(n);
  const bands = Math.max(1, Math.min(columns, n));
  for (let column = 0; column < bands; column += 1) {
    const start = Math.floor((column * n) / bands);
    const end = Math.floor(((column + 1) * n) / bands);
    const sources = fromOrder.slice(start, end).sort((a, b) => from[a]!.y - from[b]!.y);
    const targets = toOrder.slice(start, end).sort((a, b) => to[a]!.y - to[b]!.y);
    sources.forEach((source, rank) => {
      slot[source] = targets[rank]!;
    });
  }
  return slot;
}

/**
 * The logo's box inside the mark: as large as fits 90% of the width and 86% of the height, at the
 * logo's own proportions (never stretched).
 */
export function fitLogo(width: number, height: number, aspect: number): { w: number; h: number } {
  const h = Math.min(height * 0.86, (width * 0.9) / aspect);
  return { w: h * aspect, h };
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** From this height up the mark is square, with room for the word across it. */
const SQUARE_FROM = 64;

/**
 * How wide the mark is for its height. A small mark is as wide as the word, so the letters get
 * the whole height instead of a sliver of a square.
 */
export function markWidth(size: number): number {
  return size >= SQUARE_FROM ? size : Math.round(size * 2.6);
}

/**
 * How many dots write the word, from the letters' inked area in CSS pixels: spaced so the letters
 * stay dotted on a large mark, and packed tighter on a small one, where they would break up.
 */
export function wordDotCount(inkedArea: number, size: number): number {
  const spacing = Math.max(1.1, size / 60);
  return Math.round(Math.min(1400, Math.max(60, inkedArea / (spacing * spacing))));
}

export const easeInOutCubic = (t: number) => {
  const c = clamp01(t);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
};

/**
 * One loop of the mark, in seconds: the Meroidea logo, still; a scan line breaking it into dots
 * of its own colours; the dots swirling into the letters; the scan line resolving them into the
 * typed word; the word held; the scan line breaking it back into dots; the dots flying home to
 * the logo; and the scan line closing them back into the logo.
 */
export const LOGO_TIMELINE = {
  logo: 1.2,
  shatter: 0.45,
  form: 1.4,
  resolve: 0.5,
  hold: 2.2,
  dissolve: 0.5,
  release: 1.2,
  assemble: 0.45,
} as const;
export type LogoStage = keyof typeof LOGO_TIMELINE;
const STAGES = Object.keys(LOGO_TIMELINE) as LogoStage[];
export const LOGO_CYCLE = STAGES.reduce((total, stage) => total + LOGO_TIMELINE[stage], 0);

/** Where the loop is at `seconds`: the stage, and how far through it (0 to 1). */
export function logoPhase(seconds: number): { stage: LogoStage; t: number } {
  let into = ((seconds % LOGO_CYCLE) + LOGO_CYCLE) % LOGO_CYCLE;
  for (const stage of STAGES) {
    const length = LOGO_TIMELINE[stage];
    if (into < length) return { stage, t: into / length };
    into -= length;
  }
  return { stage: 'logo', t: 0 };
}

/**
 * One dot's share of a flight, staggered by where it lands so the word writes itself from left
 * to right, and comes apart in the same direction. `place` runs from 0 (left) to 1.
 */
export function staggered(t: number, place: number, spread = 0.45): number {
  return easeInOutCubic((t - clamp01(place) * spread) / (1 - spread));
}
