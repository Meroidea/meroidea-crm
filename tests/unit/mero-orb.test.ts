import { describe, expect, it } from 'vitest';

import {
  averageColour,
  easeInOutCubic,
  fitLogo,
  LOGO_CYCLE,
  LOGO_TIMELINE,
  logoPhase,
  markWidth,
  mix,
  pairByColumns,
  parseRgb,
  rgba,
  sampleMask,
  samplePixels,
  staggered,
  wordDotCount,
} from '@/components/motion/mero-orb-math';

// MeroAI's mark (ADR-086, ADR-106): the geometry, timing and colour arithmetic, without a canvas.

describe('the logo turned into dots', () => {
  // A 4×2 picture: a violet pixel top left, a blue one bottom right, the rest transparent.
  const picture = {
    width: 4,
    height: 2,
    data: new Uint8ClampedArray([
      97, 63, 175, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 25,
      151, 210, 255,
    ]),
  };

  it('gives every dot the colour of the logo pixel it sits on, unchanged', () => {
    const dots = samplePixels(picture, 2);
    expect(dots).toHaveLength(2);
    expect(dots[0]).toMatchObject({ x: -0.75, y: -0.25, colour: { r: 97, g: 63, b: 175 } });
    expect(dots[1]).toMatchObject({ x: 0.75, y: 0.25, colour: { r: 25, g: 151, b: 210 } });
  });

  it('keeps a repeated pixel’s colour when there are more dots than pixels', () => {
    const dots = samplePixels(picture, 9);
    expect(dots).toHaveLength(9);
    for (const dot of dots) {
      expect([175, 210]).toContain(dot.colour.b);
    }
  });

  it('sends each logo dot to its own letter dot, left to left and top to top', () => {
    const from = [
      { x: -1, y: 1 },
      { x: -1, y: -1 },
      { x: 1, y: 1 },
      { x: 1, y: -1 },
    ];
    const to = [
      { x: 5, y: 9 },
      { x: -5, y: 0 },
      { x: 5, y: 0 },
      { x: -5, y: 9 },
    ];
    const slot = pairByColumns(from, to, 2);
    expect([...slot].sort()).toEqual([0, 1, 2, 3]);
    // The upper left dot (y -1) lands top left (y 0), the lower left one bottom left.
    expect(to[slot[1]!]).toEqual({ x: -5, y: 0 });
    expect(to[slot[0]!]).toEqual({ x: -5, y: 9 });
    expect(to[slot[3]!]).toEqual({ x: 5, y: 0 });
    expect(to[slot[2]!]).toEqual({ x: 5, y: 9 });
  });

  it('is a one-to-one match for any number of dots', () => {
    const from = Array.from({ length: 101 }, (_, i) => ({ x: Math.sin(i), y: Math.cos(i * 3) }));
    const to = Array.from({ length: 101 }, (_, i) => ({ x: Math.cos(i * 7), y: Math.sin(i * 2) }));
    const slot = pairByColumns(from, to);
    expect(new Set(slot).size).toBe(101);
  });

  it('fits the logo at its own proportions, never stretched', () => {
    const aspect = 405 / 214;
    const small = fitLogo(83, 32, aspect);
    expect(small.w / small.h).toBeCloseTo(aspect, 9);
    expect(small.h).toBeLessThanOrEqual(32 * 0.86);
    const square = fitLogo(132, 132, aspect);
    expect(square.w).toBeCloseTo(132 * 0.9, 9);
    expect(square.w / square.h).toBeCloseTo(aspect, 9);
  });
});

describe('the dots in motion', () => {
  it('makes a small mark as wide as the word, and a large one square', () => {
    expect(markWidth(32)).toBe(83);
    expect(markWidth(20)).toBe(52);
    expect(markWidth(64)).toBe(64);
    expect(markWidth(132)).toBe(132);
  });

  it('spaces dots for the size: dotted letters when large, tighter when small, within limits', () => {
    expect(wordDotCount(1400, 132)).toBe(289);
    expect(wordDotCount(80, 32)).toBe(66);
    expect(wordDotCount(1, 20)).toBe(60);
    expect(wordDotCount(1_000_000, 400)).toBe(1400);
  });
});

describe('colours', () => {
  it('reads the forms a canvas reports back', () => {
    expect(parseRgb('#4b49ac')).toEqual({ r: 75, g: 73, b: 172 });
    expect(parseRgb('rgba(243, 121, 126, 0.5)')).toEqual({ r: 243, g: 121, b: 126 });
    expect(parseRgb('rgb(1 2 3)')).toEqual({ r: 1, g: 2, b: 3 });
    expect(parseRgb('oklch(0.5 0.1 270)')).toBeNull();
  });

  it('averages the colours of the dots in a letter', () => {
    expect(averageColour([])).toEqual({ r: 0, g: 0, b: 0 });
    expect(
      averageColour([
        { r: 97, g: 63, b: 175 },
        { r: 25, g: 151, b: 210 },
      ]),
    ).toEqual({ r: 61, g: 107, b: 193 });
  });

  it('mixes and clamps', () => {
    const black = { r: 0, g: 0, b: 0 };
    const white = { r: 255, g: 255, b: 255 };
    expect(mix(black, white, 0.5)).toEqual({ r: 128, g: 128, b: 128 });
    expect(mix(black, white, 3)).toEqual(white);
    expect(rgba(white, 2)).toBe('rgba(255, 255, 255, 1)');
  });
});

describe('the logo writing meroAI', () => {
  // A 10×4 mask with one opaque 4×2 block in the middle.
  const mask = (() => {
    const width = 10;
    const height = 4;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 1; y < 3; y += 1)
      for (let x = 3; x < 7; x += 1) data[(y * width + x) * 4 + 3] = 255;
    return { width, height, data };
  })();

  it('places every dot inside the letters, left to right, the same way each time', () => {
    const points = sampleMask(mask, 8);
    expect(points).toHaveLength(8);
    for (const p of points) {
      expect(p.x).toBeGreaterThanOrEqual(-0.4);
      expect(p.x).toBeLessThanOrEqual(0.4);
    }
    for (let i = 1; i < points.length; i += 1)
      expect(points[i]!.x).toBeGreaterThanOrEqual(points[i - 1]!.x);
    expect(sampleMask(mask, 8)).toEqual(points);
  });

  it('repeats letter pixels when there are more dots than pixels', () => {
    expect(sampleMask(mask, 50)).toHaveLength(50);
    expect(sampleMask({ width: 2, height: 2, data: new Uint8ClampedArray(16) }, 5)).toEqual([]);
  });

  it('loops: logo, breaking into dots, forming, resolving, held, dissolving, home, closing', () => {
    const { logo, shatter, form, resolve, hold, dissolve, release } = LOGO_TIMELINE;
    expect(logoPhase(0)).toEqual({ stage: 'logo', t: 0 });
    expect(logoPhase(logo + shatter / 2).stage).toBe('shatter');
    const forming = logoPhase(logo + shatter + form / 2);
    expect(forming.stage).toBe('form');
    expect(forming.t).toBeCloseTo(0.5);
    let at = logo + shatter + form;
    expect(logoPhase(at + resolve / 2).stage).toBe('resolve');
    at += resolve;
    expect(logoPhase(at + hold / 2).stage).toBe('hold');
    at += hold;
    expect(logoPhase(at + dissolve / 2).stage).toBe('dissolve');
    at += dissolve;
    expect(logoPhase(at + release / 2).stage).toBe('release');
    expect(logoPhase(LOGO_CYCLE - 0.01).stage).toBe('assemble');
    expect(logoPhase(LOGO_CYCLE + 1)).toEqual(logoPhase(1));
    expect(logoPhase(-0.01).stage).toBe('assemble');
  });

  it('comes round often: a loop is under eight seconds, the typed word held about two', () => {
    expect(LOGO_CYCLE).toBeLessThan(8);
    expect(LOGO_TIMELINE.hold).toBeGreaterThanOrEqual(2);
  });

  it('writes from left to right: the left dots land first', () => {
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
