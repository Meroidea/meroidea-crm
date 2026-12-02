'use client';

import { useEffect, useRef } from 'react';

import { BRAND_FILES } from '@/components/brand/files';
import { cn } from '@/lib/utils';

import {
  averageColour,
  easeInOutCubic,
  fitLogo,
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
  type ColourPoint,
  type Point2,
  type Rgb,
} from './mero-orb-math';

export type MeroOrbState = 'idle' | 'thinking';

const WORD = 'meroAI';
const WHITE: Rgb = { r: 255, g: 255, b: 255 };
/** The logo's violet, if the theme token cannot be read. */
const VIOLET: Rgb = { r: 97, g: 63, b: 175 };

/** MeroAI's ink (the `--meroai-ink` token, the logo's violet) as numbers: the scan line. */
function inkColour(element: Element): Rgb {
  const raw = getComputedStyle(element).getPropertyValue('--meroai-ink').trim();
  const probe = document.createElement('canvas').getContext('2d');
  if (!raw || !probe) return VIOLET;
  probe.fillStyle = raw;
  return parseRgb(String(probe.fillStyle)) ?? VIOLET;
}

/** The logo's symbol, loaded once for every mark on the page. */
let logoImage: Promise<HTMLImageElement> | null = null;
function loadLogo(): Promise<HTMLImageElement> {
  logoImage ??= new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => {
      logoImage = null;
      reject(new Error('The Meroidea logo could not be loaded.'));
    };
    image.src = BRAND_FILES.mark.src;
  });
  return logoImage;
}

/**
 * The typed word and the dots that write it. The word is drawn on a scratch canvas in the page's
 * own font and its letters sampled (sampleMask), so each dot lands inside the very letters the
 * word is later typed in. Returns the dots in mark units (x from -1 to 1 across the writing
 * width) and the CSS font that types the same word at the mark's scale.
 */
function wordGeometry(width: number, fontFamily: string): { points: Point2[]; font: string } {
  const scale = Math.max(1, 120 / width);
  const scratchWidth = Math.round(width * 2 * scale);
  const scratchHeight = Math.round(width * 0.8 * scale);
  const scratch = document.createElement('canvas');
  scratch.width = scratchWidth;
  scratch.height = scratchHeight;
  const context = scratch.getContext('2d', { willReadFrequently: true });
  if (!context) return { points: [], font: '' };
  const weight = width < 96 ? 700 : 650;
  let fontSize = scratchHeight * 0.8;
  context.font = `${weight} ${fontSize}px ${fontFamily}`;
  fontSize *= Math.min(1, (scratchWidth * 0.94) / context.measureText(WORD).width);
  context.font = `${weight} ${fontSize}px ${fontFamily}`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = '#000';
  context.fillText(WORD, scratchWidth / 2, scratchHeight / 2);
  const mask = context.getImageData(0, 0, scratchWidth, scratchHeight);
  let inked = 0;
  for (let index = 3; index < mask.data.length; index += 4) {
    if (mask.data[index]! >= 128) inked += 1;
  }
  // One scratch pixel is 0.47 / scale mark pixels: the writing spans 94% of the mark's width.
  return {
    points: sampleMask(mask, wordDotCount(inked / (scale * scale), width)),
    font: `${weight} ${(fontSize * 0.47) / scale}px ${fontFamily}`,
  };
}

/**
 * `count` dots inside the logo's symbol drawn `w` by `h`, each in the colour of the logo pixel it
 * sits on, in CSS pixels from the logo's centre.
 */
function logoDots(image: HTMLImageElement, w: number, h: number, count: number): ColourPoint[] {
  const scale = Math.max(1, 240 / w);
  const scratch = document.createElement('canvas');
  scratch.width = Math.max(1, Math.round(w * scale));
  scratch.height = Math.max(1, Math.round(h * scale));
  const context = scratch.getContext('2d', { willReadFrequently: true });
  if (!context) return [];
  context.drawImage(image, 0, 0, scratch.width, scratch.height);
  const pixels = context.getImageData(0, 0, scratch.width, scratch.height);
  return samplePixels(pixels, count).map((point) => ({
    x: (point.x * w) / 2,
    y: (point.y * w) / 2,
    colour: point.colour,
  }));
}

/**
 * The typed word, painted in the colours of the dots that land in it: each dot's colour goes on
 * a coarse grid that the browser smooths as it scales up, clipped to the letters. So when the
 * scan line turns the dots into type, the colours stay where they were.
 */
function colouredWord(
  width: number,
  height: number,
  ratio: number,
  font: string,
  dots: readonly ColourPoint[],
): HTMLCanvasElement | null {
  const step = Math.max(4, width / 18);
  const field = document.createElement('canvas');
  field.width = Math.ceil(width / step);
  field.height = Math.ceil(height / step);
  const fieldContext = field.getContext('2d');
  const out = document.createElement('canvas');
  out.width = Math.round(width * ratio);
  out.height = Math.round(height * ratio);
  const context = out.getContext('2d');
  if (!fieldContext || !context) return null;
  fieldContext.fillStyle = rgba(averageColour(dots.map((dot) => dot.colour)), 1);
  fieldContext.fillRect(0, 0, field.width, field.height);
  // Each cell takes the mean colour of its dots, so neighbouring violet and blue dots blend.
  const cells = new Map<number, Rgb[]>();
  for (const dot of dots) {
    const key = Math.floor(dot.y / step) * field.width + Math.floor(dot.x / step);
    const cell = cells.get(key);
    if (cell) cell.push(dot.colour);
    else cells.set(key, [dot.colour]);
  }
  for (const [key, colours] of cells) {
    fieldContext.fillStyle = rgba(averageColour(colours), 1);
    fieldContext.fillRect(key % field.width, Math.floor(key / field.width), 1, 1);
  }
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.font = font;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = '#000';
  context.fillText(WORD, width / 2, height / 2);
  context.globalCompositeOperation = 'source-in';
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(field, 0, 0, field.width * step, field.height * step);
  return out;
}

/**
 * MeroAI's mark. The Meroidea logo, as drawn, breaks under a thin scan line into dots of its own
 * colours; the dots swirl into the letters of "meroAI", violet ribbon above and blue below; the
 * scan line leaves the word typed, solid and crisp, in those same colours; the word holds, breaks
 * back into dots, and they fly home and close into the logo. About eight seconds a loop, on a
 * transparent ground, so it sits on the page's own background. While MeroAI works, the logo
 * rests as its dots, flowing like the ribbon with a band of light across it, and the word waits
 * until the work is done. Decorative: the words around it, or the button it sits in, carry the
 * meaning.
 *
 * Drawn on a plain canvas, no library. It pauses when off screen or in a background tab, and is
 * the typed word, still, for people who ask for reduced motion.
 */
export function MeroOrb({
  size = 32,
  state = 'idle',
  className,
}: {
  /** The mark's height in pixels; below 64 it is as wide as the word (`markWidth`). */
  size?: number;
  state?: MeroOrbState;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Read by the running animation without restarting it when the state changes.
  const stateRef = useRef<MeroOrbState>(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;

    const width = markWidth(size);
    const height = size;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);

    const INK = inkColour(canvas);
    const cx = width / 2;
    const cy = height / 2;
    const writing = width * 0.47;
    const logo = fitLogo(width, height, BRAND_FILES.mark.width / BRAND_FILES.mark.height);
    const logoLeft = cx - logo.w / 2;
    const logoRight = cx + logo.w / 2;
    // On a wide mark the dots travel sideways; their swirl stays inside its height.
    const squash = Math.min(1, height / width);
    const dot = Math.max(0.55, width / 150);
    const fade = Math.max(2, width * 0.04);

    let image: HTMLImageElement | null = null;
    // Each dot: where it sits in the logo, where it lands in the word, and its colour.
    let dots: {
      fx: number;
      fy: number;
      tx: number;
      ty: number;
      place: number;
      fill: string;
      colour: Rgb;
    }[] = [];
    let typed: HTMLCanvasElement | null = null;
    let left = 0;
    let right = 0;

    let energy = stateRef.current === 'thinking' ? 1 : 0;
    let clock = 0;
    let logoClock = 0;
    let last = performance.now();
    let frame = 0;
    let running = false;
    let cancelled = false;

    const typeWord = (from: number, to: number) => {
      if (to <= from || !typed) return;
      context.save();
      context.beginPath();
      context.rect(from, 0, to - from, height);
      context.clip();
      context.drawImage(typed, 0, 0, width, height);
      context.restore();
    };

    const drawLogo = (from: number, to: number, alpha = 1) => {
      if (to <= from || !image || alpha <= 0.01) return;
      context.save();
      context.beginPath();
      context.rect(from, 0, to - from, height);
      context.clip();
      context.globalAlpha = alpha;
      context.drawImage(image, logoLeft, cy - logo.h / 2, logo.w, logo.h);
      context.restore();
    };

    const scanLine = (x: number, strength: number) => {
      const top = cy - height * 0.4;
      const bottom = cy + height * 0.4;
      const gradient = context.createLinearGradient(0, top, 0, bottom);
      gradient.addColorStop(0, rgba(INK, 0));
      gradient.addColorStop(0.5, rgba(INK, 0.6 * strength));
      gradient.addColorStop(1, rgba(INK, 0));
      context.fillStyle = gradient;
      context.fillRect(x - 0.5, top, 1, bottom - top);
    };

    const disc = (x: number, y: number, r: number, alpha: number, fill: string) => {
      if (alpha <= 0.01) return;
      context.globalAlpha = Math.min(1, alpha);
      context.fillStyle = fill;
      context.beginPath();
      context.arc(x, y, r, 0, Math.PI * 2);
      context.fill();
    };

    // The scan line runs a little past the shape on both sides, so it enters and leaves.
    const sweep = (from: number, to: number, t: number) =>
      from - dot * 4 + (to - from + dot * 8) * easeInOutCubic(t);

    /** The logo at rest: as drawn, giving way to its flowing dots while MeroAI works. */
    const drawRest = () => {
      drawLogo(0, width, 1 - energy);
      if (energy <= 0.01) return;
      const band = logoLeft + logo.w * (((clock * 0.55) % 1.5) - 0.25);
      for (let index = 0; index < dots.length; index += 1) {
        const d = dots[index]!;
        const wave =
          Math.sin(((d.fx - logoLeft) / logo.w) * Math.PI * 2.4 - clock * 5) * logo.h * 0.05;
        const glow = Math.max(0, 1 - Math.abs(d.fx - band) / (logo.w * 0.16));
        disc(
          d.fx,
          d.fy + wave * energy,
          dot * (1.1 + glow * 0.6 * energy),
          energy * 0.95,
          glow > 0.02 ? rgba(mix(d.colour, WHITE, glow * 0.45 * energy), 1) : d.fill,
        );
      }
      context.globalAlpha = 1;
    };

    const draw = (still = false) => {
      context.clearRect(0, 0, width, height);
      if (!typed) return;
      if (still || dots.length === 0) {
        typeWord(0, width);
        return;
      }
      const { stage, t } = logoPhase(logoClock);

      if (stage === 'logo') return drawRest();
      if (stage === 'hold') return typeWord(0, width);

      if (stage === 'shatter' || stage === 'assemble') {
        // Shatter: dots behind the line, the logo ahead of it. Assemble: the other way round.
        const scan = sweep(logoLeft, logoRight, t);
        if (stage === 'shatter') drawLogo(scan, width);
        else drawLogo(0, scan);
        for (const d of dots) {
          const distance = stage === 'shatter' ? scan - d.fx : d.fx - scan;
          disc(d.fx, d.fy, dot, Math.max(0, Math.min(1, distance / fade)) * 0.95, d.fill);
        }
        context.globalAlpha = 1;
        scanLine(scan, Math.sin(Math.PI * t));
        return;
      }

      if (stage === 'resolve' || stage === 'dissolve') {
        // Ahead of the line in "resolve", behind it in "dissolve": still dots, fading at the line.
        const scan = sweep(left, right, t);
        if (stage === 'resolve') typeWord(0, scan);
        else typeWord(scan, width);
        for (const d of dots) {
          const distance = stage === 'resolve' ? d.tx - scan : scan - d.tx;
          disc(d.tx, d.ty, dot, Math.max(0, Math.min(1, distance / fade)) * 0.95, d.fill);
        }
        context.globalAlpha = 1;
        scanLine(scan, Math.sin(Math.PI * t));
        return;
      }

      // Form and release: each dot flies between its place in the logo and its place in the word.
      for (let index = 0; index < dots.length; index += 1) {
        const d = dots[index]!;
        // 0 in the logo, 1 in the letter.
        const k = stage === 'form' ? staggered(t, d.place) : 1 - staggered(t, d.place);
        const lift = Math.sin(Math.PI * k);
        const dx = d.tx - d.fx;
        const dy = d.ty - d.fy;
        const swirl = (index % 2 === 0 ? 1 : -1) * lift * 0.35;
        disc(
          d.fx + dx * k - dy * swirl,
          d.fy + dy * k + dx * swirl * squash,
          dot * (1 + lift * 0.5),
          0.95,
          d.fill,
        );
      }
      context.globalAlpha = 1;
    };

    const tick = (now: number) => {
      const seconds = Math.min(0.05, (now - last) / 1000);
      last = now;
      const target = stateRef.current === 'thinking' ? 1 : 0;
      energy += (target - energy) * Math.min(1, seconds * 3);
      clock += seconds;
      // While MeroAI works the mark rests as the logo: a word already out finishes its loop first.
      if (target === 0 || logoPhase(logoClock).stage !== 'logo') logoClock += seconds;
      draw();
      frame = requestAnimationFrame(tick);
    };

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const start = () => {
      if (running || reduced.matches || document.hidden || dots.length === 0) return;
      running = true;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };
    const stop = () => {
      running = false;
      cancelAnimationFrame(frame);
    };

    let visible = true;
    const observer = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      if (visible) start();
      else stop();
    });
    const onVisibility = () => (document.hidden || !visible ? stop() : start());
    const onMotion = () => (reduced.matches ? (stop(), draw(true)) : start());

    // Laid out once the page's font and the logo have loaded, so the letters are the brand's own.
    // Without the logo the mark is the typed word, still, in the ink.
    void Promise.all([document.fonts.ready, loadLogo().catch(() => null)]).then(([, loaded]) => {
      if (cancelled) return;
      const geometry = wordGeometry(width, getComputedStyle(canvas).fontFamily || 'sans-serif');
      const word = geometry.points.map((point) => ({
        x: cx + point.x * writing,
        y: cy + point.y * writing,
      }));
      if (word.length === 0) return;
      left = Math.min(...word.map((point) => point.x));
      right = Math.max(...word.map((point) => point.x));
      image = loaded;
      const home = loaded ? logoDots(loaded, logo.w, logo.h, word.length) : [];
      const slot = pairByColumns(home, word);
      dots = home.map((point, index) => {
        const target = word[slot[index] ?? index]!;
        return {
          fx: cx + point.x,
          fy: cy + point.y,
          tx: target.x,
          ty: target.y,
          place: right > left ? (target.x - left) / (right - left) : 0,
          fill: rgba(point.colour, 1),
          colour: point.colour,
        };
      });
      typed = colouredWord(
        width,
        height,
        ratio,
        geometry.font,
        dots.length > 0
          ? dots.map((d) => ({ x: d.tx, y: d.ty, colour: d.colour }))
          : [{ x: cx, y: cy, colour: INK }],
      );
      draw(reduced.matches);
      observer.observe(canvas);
      document.addEventListener('visibilitychange', onVisibility);
      reduced.addEventListener('change', onMotion);
      start();
    });

    return () => {
      cancelled = true;
      stop();
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      reduced.removeEventListener('change', onMotion);
    };
  }, [size]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className={cn('shrink-0', className)}
      style={{ width: markWidth(size), height: size }}
    />
  );
}
