import Image from 'next/image';

import { cn } from '@/lib/utils';

import { BRAND_FILES } from './files';

/*
 * The Meroidea logo (ADR-106), from the files in public/brand. Each piece keeps its own
 * proportions; only the arrangement changes with the room available.
 */

/** The wordmark's cap height beside the mark in the horizontal lockup, as a share of the mark. */
const WORDMARK_SHARE = 0.4;

type Variant = 'mark' | 'horizontal' | 'stacked';

/**
 * - `mark`: the ribbon symbol alone, for tight spots (rails, icons). Decorative unless `label`.
 * - `horizontal`: the symbol with the MEROIDEA wordmark beside it, for headers and footers.
 * - `stacked`: the full logo exactly as drawn, symbol over wordmark, for sign-in and hero spots.
 *
 * `height` is the height of the whole logo in pixels. It is named "Meroidea" for screen readers
 * through the wordmark's alt text (or `label` on a mark alone).
 */
export function MeroideaLogo({
  variant = 'horizontal',
  height,
  label,
  preload = false,
  className,
}: {
  variant?: Variant;
  height: number;
  /** Accessible name for a mark used on its own as a link or heading. */
  label?: string;
  /** Load straight away: for a logo above the fold on a public page. */
  preload?: boolean;
  className?: string;
}) {
  if (variant === 'mark' || variant === 'stacked') {
    const file = BRAND_FILES[variant === 'mark' ? 'mark' : 'stacked'];
    const alt = variant === 'stacked' ? 'Meroidea' : (label ?? '');
    return (
      <Image
        src={file.src}
        width={file.width}
        height={file.height}
        alt={alt}
        preload={preload}
        draggable={false}
        className={cn('shrink-0 select-none', className)}
        style={{ height, width: 'auto' }}
      />
    );
  }

  const wordHeight = Math.round(height * WORDMARK_SHARE);
  return (
    <span
      className={cn('inline-flex shrink-0 items-center select-none', className)}
      style={{ gap: Math.round(height * 0.28), height }}
    >
      <Image
        src={BRAND_FILES.mark.src}
        width={BRAND_FILES.mark.width}
        height={BRAND_FILES.mark.height}
        alt=""
        preload={preload}
        draggable={false}
        style={{ height, width: 'auto' }}
      />
      <Image
        src={BRAND_FILES.wordmark.src}
        width={BRAND_FILES.wordmark.width}
        height={BRAND_FILES.wordmark.height}
        alt="Meroidea"
        preload={preload}
        draggable={false}
        style={{ height: wordHeight, width: 'auto' }}
      />
    </span>
  );
}
