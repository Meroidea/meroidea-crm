'use client';

import { useEffect, useRef } from 'react';

import { MARK_ASPECT, paintMark } from '@/components/brand/meroidea-logo-canvas';
import { cn } from '@/lib/utils';

import {
  dotSpacing,
  easeInOutCubic,
  fibonacciSphere,
  helixPoint,
  honeycomb,
  LOGO_TIMELINE,
  logoPhase,
  markWidth,
  mix,
  rgba,
  rotate,
  spiralSplit,
  staggered,
  type Rgb,
} from './mero-orb-math';

export type MeroOrbState = 'idle' | 'thinking';

/** Meroidea's two colours, from the logo's artwork (ADR-126). They never follow a theme. */
const ORANGE: Rgb = { r: 239, g: 119, b: 24 };
const NAVY: Rgb = { r: 17, g: 73, b: 133 };
const GLOW: Rgb = { r: 255, g: 255, b: 255 };

type LogoDot = { x: number; y: number; color: Rgb; orange: boolean };

/**
 * The dots that draw the ribbons: the logo is painted on a scratch canvas and sampled, so each
 * dot sits on the finished logo and takes the very shade it has there. Left to right, in mark
 * units (x from -1 to 1 across the ribbons).
 */
function logoDots(width: number): LogoDot[] {
  const scratch = document.createElement('canvas');
  const across = Math.max(200, Math.round(width * 2));
  scratch.width = across;
  scratch.height = Math.ceil(across * MARK_ASPECT);
  const context = scratch.getContext('2d', { willReadFrequently: true });
  if (!context) return [];
  paintMark(context, across / 2, scratch.height / 2, across);
  const mask = context.getImageData(0, 0, across, scratch.height);
  return honeycomb(mask, (dotSpacing(width) * across) / width).map(({ x, y }) => {
    const column = Math.min(across - 1, Math.floor(((x + 1) * across) / 2));
    const row = Math.min(
      scratch.height - 1,
      Math.max(0, Math.floor(y * (across / 2) + scratch.height / 2)),
    );
    const at = (row * across + column) * 4;
    const color = { r: mask.data[at]!, g: mask.data[at + 1]!, b: mask.data[at + 2]! };
    return { x, y, color, orange: color.r > color.b };
  });
}

/**
 * MeroAI's mark (ADR-146). A turning sphere of orange and navy dots, the two colours winding
 * around each other, streams out into a double helix, and the strands fold into Meroidea's two
 * ribbons. A beam of light crosses them and leaves the finished logo; it holds, breaks back into
 * dots, and they spiral home. Under eight seconds a loop, on a transparent ground. While MeroAI
 * works it stays a sphere, spinning faster inside two orbiting sparks, one in each colour.
 * Decorative: the words beside it, or the button it sits in, carry the name.
 *
 * Drawn on a plain canvas, no library. It pauses when off screen or in a background tab, and is
 * the logo, still, for people who ask for reduced motion.
 */
export function MeroOrb({
  size = 32,
  state = 'idle',
  className,
}: {
  /** The mark's height in pixels; below 64 it is as wide as the ribbons (`markWidth`). */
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

    const cx = width / 2;
    const cy = height / 2;
    const radius = height * 0.4;
    const logoWidth = Math.min(width * 0.96, (height * 0.96) / MARK_ASPECT);
    const half = logoWidth / 2;
    const helixHeight = Math.min(height * 0.3, half * 0.6);
    const dot = dotSpacing(logoWidth) * 0.43;
    // Comet tails and flecks of light need room; a small mark stays clean.
    const roomy = height >= 64;

    const dots = logoDots(logoWidth);
    if (dots.length === 0) return;
    const sphere = fibonacciSphere(dots.length);
    const oranges = dots.filter((entry) => entry.orange).length;
    const isOrange = spiralSplit(sphere, oranges);
    const targets = {
      orange: dots.filter((entry) => entry.orange),
      navy: dots.filter((entry) => !entry.orange),
    };

    // The finished logo, painted once at the screen's own resolution.
    const logo = document.createElement('canvas');
    logo.width = canvas.width;
    logo.height = canvas.height;
    const logoContext = logo.getContext('2d');
    if (!logoContext) return;
    logoContext.setTransform(ratio, 0, 0, ratio, 0, 0);
    paintMark(logoContext, cx, cy, logoWidth);

    // Where each sphere dot lands: settled as each loop leaves the sphere, within its own colour
    // and by where the dots are then, so the streams never tangle.
    let landing: LogoDot[] = [];
    let wasSphere = true;
    let trails: { x: number; y: number }[] = [];

    let yaw = 0;
    let energy = stateRef.current === 'thinking' ? 1 : 0;
    let clock = 0;
    let logoClock = LOGO_TIMELINE.sphere * 0.4;
    let last = performance.now();
    let frame = 0;
    let running = false;

    const disc = (x: number, y: number, r: number, color: Rgb, alpha: number) => {
      if (alpha <= 0.01) return;
      context.fillStyle = rgba(color, alpha);
      context.beginPath();
      context.arc(x, y, Math.max(0.3, r), 0, Math.PI * 2);
      context.fill();
    };

    /** The finished logo between two edges, its slanted cut following the ribbons. */
    const slant = height * 0.16;
    const finished = (from: number, to: number) => {
      if (to <= from) return;
      context.save();
      context.beginPath();
      context.moveTo(from + slant, 0);
      context.lineTo(to + slant, 0);
      context.lineTo(to - slant, height);
      context.lineTo(from - slant, height);
      context.closePath();
      context.clip();
      context.drawImage(logo, 0, 0, width, height);
      context.restore();
    };

    /** The beam that turns dots into ribbon: orange above, navy below, white-hot between. */
    const beam = (x: number, strength: number) => {
      const gradient = context.createLinearGradient(x + slant, 0, x - slant, height);
      gradient.addColorStop(0, rgba(ORANGE, 0));
      gradient.addColorStop(0.3, rgba(ORANGE, 0.9 * strength));
      gradient.addColorStop(0.7, rgba(NAVY, 0.9 * strength));
      gradient.addColorStop(1, rgba(NAVY, 0));
      context.strokeStyle = gradient;
      context.lineWidth = Math.max(0.8, height / 70);
      context.beginPath();
      context.moveTo(x + slant, 0);
      context.lineTo(x - slant, height);
      context.stroke();
    };

    /** Light passing over the finished ribbons, and only over them. */
    const gleam = (t: number) => {
      if (t <= 0 || t >= 1) return;
      const x = -width * 0.3 + width * 1.6 * easeInOutCubic(t);
      const reach = width * 0.16;
      const gradient = context.createLinearGradient(x - reach, 0, x + reach, reach);
      gradient.addColorStop(0, rgba(GLOW, 0));
      gradient.addColorStop(0.5, rgba(GLOW, 0.6));
      gradient.addColorStop(1, rgba(GLOW, 0));
      context.save();
      context.globalCompositeOperation = 'source-atop';
      context.fillStyle = gradient;
      context.fillRect(0, 0, width, height);
      context.restore();
    };

    /** Two sparks circling the sphere while MeroAI works; `front` draws the near half. */
    const sparks = (front: boolean) => {
      if (energy < 0.02) return;
      [ORANGE, NAVY].forEach((color, which) => {
        const tilt = which === 0 ? 0.42 : -0.42;
        for (let step = 0; step < 16; step += 1) {
          const angle = clock * (which === 0 ? 3.1 : -2.7) - (which === 0 ? step : -step) * 0.075;
          const depth = Math.sin(angle);
          if (depth > 0 !== front) continue;
          const reach = Math.min(radius * 1.18, half);
          const px = Math.cos(angle) * reach;
          const py = depth * reach * 0.28;
          disc(
            cx + px * Math.cos(tilt) - py * Math.sin(tilt),
            cy + px * Math.sin(tilt) + py * Math.cos(tilt),
            dot * (1.35 - step * 0.06) * (1 + depth * 0.25),
            color,
            energy * (1 - step / 16) ** 1.6 * (front ? 1 : 0.45),
          );
        }
      });
    };

    const draw = (still = false) => {
      context.clearRect(0, 0, width, height);
      if (still) {
        finished(-slant, width + slant);
        return;
      }
      const { stage, t } = logoPhase(logoClock);

      if (stage === 'hold') {
        finished(-slant, width + slant);
        gleam((t * LOGO_TIMELINE.hold - 0.35) / 0.95);
        return;
      }

      const spread = 1 + Math.sin(clock * 2.4) * 0.025;
      const ball = sphere.map((base) => rotate(base, yaw, 0.38));

      if (stage === 'sphere') {
        wasSphere = true;
        trails = [];
      } else if (wasSphere) {
        wasSphere = false;
        landing = new Array<LogoDot>(sphere.length);
        for (const colour of ['orange', 'navy'] as const) {
          ball
            .map((_, index) => index)
            .filter((index) => isOrange[index] === (colour === 'orange'))
            .sort((a, b) => ball[a]!.x - ball[b]!.x)
            .forEach((index, position) => (landing[index] = targets[colour][position]!));
        }
      }

      if (stage === 'sphere') {
        sparks(false);
        // Far side first, so the near dots sit on top and the ball reads as glass.
        for (const near of [false, true]) {
          const sweep = Math.sin(clock * 2.2);
          ball.forEach((point, index) => {
            if (point.z > 0 !== near) return;
            const glow = energy * Math.max(0, 1 - Math.abs(point.y - sweep) * 2.5);
            disc(
              cx + point.x * radius * spread,
              cy + point.y * radius * spread,
              dot * (0.78 + point.z * 0.34 + glow * 0.4),
              isOrange[index] ? ORANGE : NAVY,
              near ? 0.55 + point.z * 0.45 : 0.16 + (point.z + 1) * 0.12,
            );
          });
        }
        sparks(true);
        return;
      }

      // The beam runs a little past the ribbons on both sides, so it enters and leaves.
      const scan = cx - half - slant * 2 + (logoWidth + slant * 4) * easeInOutCubic(t);
      if (stage === 'resolve') finished(-slant, scan);
      if (stage === 'dissolve') finished(scan, width + slant);

      const next: { x: number; y: number }[] = [];
      const layers: { z: number; paint: () => void }[] = [];
      for (let index = 0; index < ball.length; index += 1) {
        const target = landing[index]!;
        const tx = cx + target.x * half;
        const ty = cy + target.y * half;

        if (stage === 'resolve' || stage === 'dissolve') {
          const edge = scan - ((ty - cy) / (height / 2)) * slant;
          const ahead = stage === 'resolve' ? tx - edge : edge - tx;
          if (ahead <= 0) continue;
          // Dots about to be met by the beam flare up.
          const flare = Math.max(0, 1 - ahead / (width * 0.12));
          disc(tx, ty, dot * (1 + flare * 0.5), mix(target.color, GLOW, flare * 0.45), 1);
          continue;
        }

        const from = ball[index]!;
        const orange = isOrange[index]!;
        const base = orange ? ORANGE : NAVY;
        const place = (target.x + 1) / 2;
        const scatter = Math.sin(index * 12.9898);
        const sx = cx + from.x * radius * spread;
        const sy = cy + from.y * radius * spread;
        let x: number;
        let y: number;
        let z: number;
        /** 0 while loose, 1 once it is part of the ribbons. */
        let settled: number;

        if (stage === 'form') {
          // Sphere to helix, then helix to ribbons; the two overlap, so nothing ever stops.
          const out = staggered(Math.min(1, t / 0.55), place, 0.35);
          settled = staggered(Math.max(0, (t - 0.42) / 0.58), place, 0.5);
          const strand = helixPoint(target.x, orange, clock * 2.6, helixHeight, scatter);
          x = sx + (cx + strand.x * half - sx) * out;
          y = sy + (cy + strand.y - sy) * out;
          z = from.z + (strand.z - from.z) * out;
          // The ribbons flutter once as they are laid down.
          const flutter = Math.sin(target.x * 5 - t * 14) * height * 0.05 * (1 - settled);
          x += (tx - x) * settled;
          y += (ty + flutter - y) * settled;
          z *= 1 - settled;
        } else {
          // Home again: a vortex that tightens into the sphere.
          const back = staggered(t, 1 - Math.abs(target.x), 0.35);
          settled = 1 - back;
          const lift = Math.sin(Math.PI * back);
          const turn = lift * 1.5;
          const mx = tx + (sx - tx) * back - cx;
          const my = ty + (sy - ty) * back - cy;
          const squash = Math.min(1, height / width);
          const swell = 1 + lift * scatter * 0.16;
          x = cx + (mx * Math.cos(turn) - (my * Math.sin(turn)) / squash) * swell;
          y = cy + (mx * Math.sin(turn) * squash + my * Math.cos(turn)) * swell;
          z = from.z * back + lift * Math.sin(index);
        }

        // Nothing leaves the canvas, whatever the shape of the mark.
        x = Math.min(width - dot, Math.max(dot, x));
        y = Math.min(height - dot, Math.max(dot, y));
        const before = trails[index];
        next[index] = { x, y };
        const color = mix(base, target.color, settled);
        const alpha = 0.3 + 0.7 * Math.max(settled, (z + 1) / 2);
        const r = dot * (settled + (1 - settled) * (0.85 + z * 0.35));
        layers.push({
          z,
          paint: () => {
            if (roomy && before && Math.hypot(x - before.x, y - before.y) > 0.8) {
              context.strokeStyle = rgba(color, alpha * 0.28);
              context.lineWidth = r * 1.3;
              context.beginPath();
              context.moveTo(x - (x - before.x) * 4, y - (y - before.y) * 4);
              context.lineTo(x, y);
              context.stroke();
            }
            disc(x, y, r, color, alpha);
          },
        });
      }
      trails = next;
      layers.sort((a, b) => a.z - b.z).forEach((layer) => layer.paint());

      if (stage === 'resolve' || stage === 'dissolve') beam(scan, Math.sin(Math.PI * t));
    };

    const tick = (now: number) => {
      const seconds = Math.min(0.05, (now - last) / 1000);
      last = now;
      const target = stateRef.current === 'thinking' ? 1 : 0;
      energy += (target - energy) * Math.min(1, seconds * 3);
      clock += seconds;
      // While MeroAI works the mark rests as the sphere: a logo already out finishes its loop
      // first.
      if (target === 0 || logoPhase(logoClock).stage !== 'sphere') logoClock += seconds;
      yaw += seconds * (0.7 + energy * 1.6);
      draw();
      frame = requestAnimationFrame(tick);
    };

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let visible = true;
    const start = () => {
      if (running || reduced.matches || document.hidden || !visible) return;
      running = true;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };
    const stop = () => {
      running = false;
      cancelAnimationFrame(frame);
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      if (visible) start();
      else stop();
    });
    const onVisibility = () => (document.hidden ? stop() : start());
    const onMotion = () => (reduced.matches ? (stop(), draw(true)) : start());

    draw(reduced.matches);
    observer.observe(canvas);
    document.addEventListener('visibilitychange', onVisibility);
    reduced.addEventListener('change', onMotion);
    start();

    return () => {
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
      data-slot="mero-orb"
      className={cn('shrink-0', className)}
      style={{ width: markWidth(size), height: size }}
    />
  );
}
