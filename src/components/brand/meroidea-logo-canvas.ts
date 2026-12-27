import {
  LOGO_FACES,
  MARK_HEIGHT,
  MARK_WIDTH,
  STOP_OFFSETS,
} from '@/components/brand/meroidea-logo-art';

/** The ribbons' height for a width of 1. */
export const MARK_ASPECT = MARK_HEIGHT / MARK_WIDTH;

/**
 * Meroidea's ribbons painted on a canvas from the same artwork as `MeroideaMark`, `width` wide
 * and centred on `cx`, `cy`: for MeroAI's mark, whose dots become the logo (ADR-146).
 */
export function paintMark(
  context: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  width: number,
): void {
  const scale = width / MARK_WIDTH;
  context.save();
  context.translate(cx - width / 2, cy - (width * MARK_ASPECT) / 2);
  context.scale(scale, scale);
  context.lineWidth = 0.5;
  context.lineJoin = 'round';
  for (const { d, line, stops } of LOGO_FACES) {
    const gradient = context.createLinearGradient(...line);
    stops.forEach((color, index) => gradient.addColorStop(STOP_OFFSETS[index]!, color));
    const path = new Path2D(d);
    context.fillStyle = gradient;
    context.strokeStyle = gradient;
    context.fill(path);
    // The hairline closes the seams that anti-aliasing leaves between two faces.
    context.stroke(path);
  }
  context.restore();
}
