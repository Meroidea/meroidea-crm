import { describe, expect, it } from 'vitest';

import {
  dotSpacing,
  easeInOutCubic,
  fibonacciSphere,
  helixPoint,
  honeycomb,
  LOGO_CYCLE,
  LOGO_TIMELINE,
  logoPhase,
  markWidth,
  mix,
  parseRgb,
  rgba,
  rotate,
  spiralSplit,
  staggered,
} from '@/components/motion/mero-orb-math';

// MeroAI's mark (ADR-078, ADR-146): the geometry, timing and colour arithmetic, without a canvas.

describe('the sphere', () => {
  it('puts every dot on the unit sphere, pole to pole', () => {
    const points = fibonacciSphere(500);
    expect(points).toHaveLength(500);
    for (const p of points) expect(Math.hypot(p.x, p.y, p.z)).toBeCloseTo(1, 9);
    expect(points[0]?.y).toBe(1);
    expect(points.at(-1)?.y).toBe(-1);
  });

  it('turning keeps a dot on the sphere', () => {
    const p = rotate({ x: 0.6, y: 0, z: 0.8 }, 1.2, 0.4);
    expect(Math.hypot(p.x, p.y, p.z)).toBeCloseTo(1, 9);
    expect(rotate({ x: 1, y: 0, z: 0 }, 0, 0)).toEqual({ x: 1, y: 0, z: 0 });
  });
});

describe('the dots in motion', () => {
  it('makes a small mark as wide as the ribbons, and a large one square', () => {
    expect(markWidth(32)).toBe(64);
    expect(markWidth(20)).toBe(40);
    expect(markWidth(64)).toBe(64);
    expect(markWidth(132)).toBe(132);
  });

  it('spaces dots for the size, and never closer than can be seen', () => {
    expect(dotSpacing(200)).toBe(4);
    expect(dotSpacing(20)).toBe(1.7);
  });

  it('gives each colour exactly as many dots as its ribbon needs, in one winding band', () => {
    const sphere = fibonacciSphere(400);
    const split = spiralSplit(sphere, 170);
    expect(split.filter(Boolean)).toHaveLength(170);
    expect(split).toHaveLength(400);
    // Both colours reach the top half and the bottom half.
    for (const half of [split.slice(0, 200), split.slice(200)]) {
      expect(half.filter(Boolean).length).toBeGreaterThan(40);
      expect(half.filter((orange) => !orange).length).toBeGreaterThan(40);
    }
  });

  it('keeps the two strands of the helix opposite each other', () => {
    for (const along of [-1, -0.4, 0, 0.7, 1]) {
      const orange = helixPoint(along, true, 0.8, 20, 0);
      const navy = helixPoint(along, false, 0.8, 20, 0);
      expect(orange.x).toBe(along);
      expect(orange.y + navy.y).toBeCloseTo(0, 9);
      expect(orange.z + navy.z).toBeCloseTo(0, 9);
      expect(Math.abs(orange.y)).toBeLessThanOrEqual(20);
    }
  });
});

describe('orb colours from the theme', () => {
  it('reads the forms a canvas reports back', () => {
    expect(parseRgb('#4b49ac')).toEqual({ r: 75, g: 73, b: 172 });
    expect(parseRgb('rgba(243, 121, 126, 0.5)')).toEqual({ r: 243, g: 121, b: 126 });
    expect(parseRgb('rgb(1 2 3)')).toEqual({ r: 1, g: 2, b: 3 });
    expect(parseRgb('oklch(0.5 0.1 270)')).toBeNull();
  });

  it('mixes and clamps', () => {
    const black = { r: 0, g: 0, b: 0 };
    const white = { r: 255, g: 255, b: 255 };
    expect(mix(black, white, 0.5)).toEqual({ r: 128, g: 128, b: 128 });
    expect(mix(black, white, 3)).toEqual(white);
    expect(rgba(white, 2)).toBe('rgba(255, 255, 255, 1)');
  });
});

describe('the orb becoming the logo', () => {
  // A 10×4 mask with one opaque 4×2 block in the middle.
  const mask = (() => {
    const width = 10;
    const height = 4;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 1; y < 3; y += 1)
      for (let x = 3; x < 7; x += 1) data[(y * width + x) * 4 + 3] = 255;
    return { width, height, data };
  })();

  it('places every dot inside the shape, left to right, evenly spaced', () => {
    const points = honeycomb(mask, 1);
    expect(points.length).toBeGreaterThan(4);
    for (const p of points) {
      expect(Math.abs(p.x)).toBeLessThanOrEqual(0.4);
      expect(Math.abs(p.y)).toBeLessThanOrEqual(0.2);
    }
    for (let i = 1; i < points.length; i += 1)
      expect(points[i]!.x).toBeGreaterThanOrEqual(points[i - 1]!.x);
    // One mask pixel is 0.2 here: no two dots are closer than the spacing asked for.
    points.forEach((a, i) =>
      points
        .slice(i + 1)
        .forEach((b) => expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(0.199)),
    );
  });

  it('draws nothing for an empty shape', () => {
    expect(honeycomb({ width: 2, height: 2, data: new Uint8ClampedArray(16) }, 1)).toEqual([]);
  });

  it('loops: sphere, dots forming, resolving into the logo, held, dissolving, back', () => {
    const { sphere, form, resolve, hold, dissolve } = LOGO_TIMELINE;
    expect(logoPhase(0)).toEqual({ stage: 'sphere', t: 0 });
    const forming = logoPhase(sphere + form / 2);
    expect(forming.stage).toBe('form');
    expect(forming.t).toBeCloseTo(0.5);
    expect(logoPhase(sphere + form + resolve / 2).stage).toBe('resolve');
    expect(logoPhase(sphere + form + resolve + hold / 2).stage).toBe('hold');
    expect(logoPhase(sphere + form + resolve + hold + dissolve / 2).stage).toBe('dissolve');
    expect(logoPhase(LOGO_CYCLE - 0.01).stage).toBe('release');
    expect(logoPhase(LOGO_CYCLE + 1)).toEqual(logoPhase(1));
    expect(logoPhase(-1).stage).toBe('release');
  });

  it('comes round often: a loop is under eight seconds, the logo held about two', () => {
    expect(LOGO_CYCLE).toBeLessThan(8);
    expect(LOGO_TIMELINE.hold).toBeGreaterThanOrEqual(1.8);
  });

  it('builds from left to right: the left dots land first', () => {
    expect(staggered(0.5, 0)).toBeGreaterThan(staggered(0.5, 1));
    expect(staggered(0, 0)).toBe(0);
    expect(staggered(1, 1)).toBe(1);
  });

  it('eases in and out', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(0.5)).toBe(0.5);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(2)).toBe(1);
  });
});
