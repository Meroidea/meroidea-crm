/**
 * The Meroidea logo files in public/brand (ADR-106) and their intrinsic sizes. They are the
 * owner's artwork lifted off its backdrop pixel for pixel: never recolour, redraw or stretch them.
 */
export const BRAND_FILES = {
  /** The ribbon symbol alone. */
  mark: { src: '/brand/meroidea-mark.png', width: 405, height: 214 },
  /** The MEROIDEA lettering alone. */
  wordmark: { src: '/brand/meroidea-wordmark.png', width: 496, height: 67 },
  /** The full logo as drawn: symbol over lettering. */
  stacked: { src: '/brand/meroidea-logo.png', width: 496, height: 299 },
} as const;
