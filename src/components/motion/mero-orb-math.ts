/**
 * The geometry, timing and colour arithmetic behind MeroAI's mark (ADR-078, ADR-146): a sphere
 * of orange and navy dots that stretches into a turning double helix, folds into Meroidea's two
 * ribbons, and goes back again. Pure, so it is tested without a canvas.
 */

export type Vec3 = { x: number; y: number; z: number };
export type Rgb = { r: number; g: number; b: number };

/**
 * `count` points spread evenly over a unit sphere (the Fibonacci lattice): no clumps at the
 * poles, which a random spread would give, so the shell reads as a smooth surface.
 */
export function fibonacciSphere(count: number): Vec3[] {
  const points: Vec3[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let index = 0; index < count; index += 1) {
    const y = 1 - (index / Math.max(1, count - 1)) * 2;
    const radius = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * index;
    points.push({ x: Math.cos(theta) * radius, y, z: Math.sin(theta) * radius });
  }
  return points;
}

/** Turns a point about the vertical axis, then tilts it towards the viewer. */
export function rotate(point: Vec3, yaw: number, tilt: number): Vec3 {
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const x = point.x * cosY + point.z * sinY;
  const z1 = -point.x * sinY + point.z * cosY;
  const cosX = Math.cos(tilt);
  const sinX = Math.sin(tilt);
  return { x, y: point.y * cosX - z1 * sinX, z: point.y * sinX + z1 * cosX };
}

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

export type Point2 = { x: number; y: number };

/**
 * Points inside the opaque pixels of a mask (a shape drawn on a canvas), on a honeycomb grid
 * `spacing` mask pixels apart, so the dots draw the shape evenly. Centred and scaled so x runs
 * from -1 to 1 across the mask's width, y on the same scale. Sorted left to right.
 */
export function honeycomb(
  mask: { width: number; height: number; data: ArrayLike<number> },
  spacing: number,
): Point2[] {
  const half = mask.width / 2;
  const rise = (spacing * Math.sqrt(3)) / 2;
  const points: Point2[] = [];
  // From the middle outwards, so the pattern is centred on the shape.
  const rows = Math.ceil(mask.height / 2 / rise);
  const columns = Math.ceil(half / spacing) + 1;
  for (let row = -rows; row <= rows; row += 1) {
    const shift = row % 2 === 0 ? 0 : spacing / 2;
    for (let column = -columns; column <= columns; column += 1) {
      const x = column * spacing + shift;
      const y = row * rise;
      const px = Math.floor(half + x);
      const py = Math.floor(mask.height / 2 + y);
      if (px < 0 || py < 0 || px >= mask.width || py >= mask.height) continue;
      if ((mask.data[(py * mask.width + px) * 4 + 3] ?? 0) < 128) continue;
      points.push({ x: x / half, y: y / half });
    }
  }
  return points.sort((a, b) => a.x - b.x || a.y - b.y);
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** From this height up the mark is square, with room for the ribbons across it. */
const SQUARE_FROM = 64;

/**
 * How wide the mark is for its height. A small mark is as wide as the ribbons, so they get the
 * whole height instead of a sliver of a square.
 */
export function markWidth(size: number): number {
  return size >= SQUARE_FROM ? size : Math.round(size * 2);
}

/** The space between two dots of the ribbons, in CSS pixels, for a mark this wide. */
export const dotSpacing = (width: number) => Math.max(1.7, width / 50);

/**
 * Which dots of the sphere are orange: `orange` of them, in one band that winds around the
 * sphere from pole to pole while the navy ones wind between, so the two colours chase each other
 * as it turns. Every dot keeps its colour's ribbon for good.
 */
export function spiralSplit(points: readonly Vec3[], orange: number): boolean[] {
  const score = points.map((point) => Math.sin(Math.atan2(point.z, point.x) + point.y * 2.6));
  const chosen = new Array<boolean>(points.length).fill(false);
  score
    .map((_, index) => index)
    .sort((a, b) => score[b]! - score[a]! || a - b)
    .slice(0, orange)
    .forEach((index) => (chosen[index] = true));
  return chosen;
}

/**
 * A place on the double helix the dots pass through between the sphere and the logo. `along`
 * runs from -1 to 1; the two strands turn opposite each other; `scatter` (-1 to 1) gives the
 * strand its thickness.
 */
export function helixPoint(
  along: number,
  orange: boolean,
  spin: number,
  height: number,
  scatter: number,
): Vec3 {
  const angle = along * Math.PI * 1.5 + spin + (orange ? 0 : Math.PI) + scatter * 0.32;
  const radius = height * (1 + scatter * 0.1);
  return { x: along, y: Math.sin(angle) * radius, z: Math.cos(angle) };
}

export const easeInOutCubic = (t: number) => {
  const c = clamp01(t);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
};

/**
 * One loop of the mark, in seconds: the turning sphere; its dots streaming into a double helix
 * and folding into the ribbons; a beam of light turning the dots into the finished logo; the logo
 * held; the beam breaking it back into dots; and the dots spiralling back into the sphere.
 */
export const LOGO_TIMELINE = {
  sphere: 1.2,
  form: 2.2,
  resolve: 0.55,
  hold: 1.9,
  dissolve: 0.5,
  release: 1.35,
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
  return { stage: 'sphere', t: 0 };
}

/**
 * One dot's share of a flight, staggered by where it lands so the logo builds from left to
 * right, and comes apart in the same direction. `place` runs from 0 (left) to 1.
 */
export function staggered(t: number, place: number, spread = 0.45): number {
  return easeInOutCubic((t - clamp01(place) * spread) / (1 - spread));
}
