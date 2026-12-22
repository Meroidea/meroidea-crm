import { useId, type CSSProperties } from 'react';

import {
  LOGO_FACES,
  LOGO_LETTERS,
  MARK_HEIGHT,
  MARK_VIEW_BOX,
  MARK_WIDTH,
  STOP_OFFSETS,
  letterColor,
  WORD_HEIGHT,
  WORD_VIEW_BOX,
  WORD_WIDTH,
} from '@/components/brand/meroidea-logo-art';
import { cn } from '@/lib/utils';

/**
 * How the logo moves (globals.css, ADR-121). `still`: never. `once`: the ribbons unfold when it
 * appears, and a light passes over them on hover. `ambient`: the same, and the light keeps
 * passing now and then; for quiet pages where the logo stands alone. `loading`: the ribbons fold
 * open and closed for as long as PageLoader shows them (ADR-128). Nothing moves for people who ask
 * for less motion.
 */
export type LogoMotion = 'still' | 'once' | 'ambient' | 'loading';

const MOTION_CLASS: Record<LogoMotion, string> = {
  still: '',
  once: 'mi-logo mi-logo-enter',
  ambient: 'mi-logo mi-logo-enter mi-logo-ambient',
  loading: 'mi-logo-loading',
};

function MarkArt({ height, gleam }: { height?: number; gleam: boolean }) {
  // The gradients need ids of their own: several logos can be on one page, some of them hidden.
  const id = useId();
  return (
    <svg
      aria-hidden
      focusable="false"
      viewBox={MARK_VIEW_BOX}
      height={height}
      width={height && Math.round((height * MARK_WIDTH) / MARK_HEIGHT)}
      className={height ? 'shrink-0' : 'h-auto w-full'}
    >
      <defs>
        {LOGO_FACES.map(({ line: [x1, y1, x2, y2], stops }, index) => (
          <linearGradient
            key={index}
            id={`${id}-${index}`}
            gradientUnits="userSpaceOnUse"
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
          >
            {stops.map((color, stop) => (
              <stop key={stop} offset={STOP_OFFSETS[stop]} stopColor={color} />
            ))}
          </linearGradient>
        ))}
        {gleam && (
          <>
            <linearGradient id={`${id}-light`}>
              <stop offset="0" stopColor="#fff" stopOpacity="0" />
              <stop offset="0.5" stopColor="#fff" stopOpacity="0.6" />
              <stop offset="1" stopColor="#fff" stopOpacity="0" />
            </linearGradient>
            <clipPath id={`${id}-shape`}>
              {LOGO_FACES.map(({ d }, index) => (
                <path key={index} d={d} />
              ))}
            </clipPath>
          </>
        )}
      </defs>
      {LOGO_FACES.map(({ d, ribbon, fold }, index) => (
        // The hairline stroke closes the seams that anti-aliasing leaves between two faces.
        <path
          key={index}
          d={d}
          fill={`url(#${id}-${index})`}
          stroke={`url(#${id}-${index})`}
          strokeWidth="0.5"
          strokeLinejoin="round"
          className={`mi-face mi-fold-${fold}`}
          style={{ '--mi-step': ribbon === 'navy' ? index - 3 : index } as CSSProperties}
        />
      ))}
      {gleam && (
        <g clipPath={`url(#${id}-shape)`}>
          <rect
            className="mi-gleam"
            x="-130"
            y="-20"
            width="110"
            height="250"
            fill={`url(#${id}-light)`}
          />
        </g>
      )}
    </svg>
  );
}

/**
 * The ribbons on their own, beside words that already say "Meroidea" or where space is short.
 * Without a height they fill the width that `className` gives them.
 */
export function MeroideaMark({
  height,
  motion = 'still',
  className,
}: {
  height?: number;
  motion?: LogoMotion;
  className?: string;
}) {
  return (
    <span aria-hidden className={cn('inline-flex shrink-0', MOTION_CLASS[motion], className)}>
      <MarkArt height={height} gleam={motion === 'once' || motion === 'ambient'} />
    </span>
  );
}

/** The lettering on its own. Decorative: whatever shows it also says the name in text. */
export function MeroideaWordmark({
  className,
  style,
}: {
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      aria-hidden
      focusable="false"
      viewBox={WORD_VIEW_BOX}
      className={cn('shrink-0', className)}
      style={style}
    >
      {LOGO_LETTERS.map((d, index) => (
        <path
          key={index}
          d={d}
          fill={letterColor(index)}
          fillRule="evenodd"
          className="mi-letter"
          style={{ '--mi-step': index } as CSSProperties}
        />
      ))}
    </svg>
  );
}

/**
 * Meroidea's logo (ADR-121). For Meroidea's own pages: inside a business and on the pages it
 * shares use BrandMark, where the business's own mark leads (ADR-113, ADR-122). `height` is the ribbons' height in
 * pixels; the lettering is sized from it. Screen readers hear `label`.
 */
export function MeroideaLogo({
  height = 26,
  layout = 'row',
  motion = 'once',
  label = 'Meroidea',
  className,
}: {
  height?: number;
  layout?: 'row' | 'stacked';
  motion?: LogoMotion;
  label?: string;
  className?: string;
}) {
  const stacked = layout === 'stacked';
  // Stacked keeps the proportions of the original picture.
  const wordHeight = height * (stacked ? 0.297 : 0.54);
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center',
        stacked && 'flex-col',
        MOTION_CLASS[motion],
        className,
      )}
      style={{ gap: height * (stacked ? 0.108 : 0.36) }}
    >
      <MarkArt height={height} gleam={motion !== 'still'} />
      <MeroideaWordmark
        style={{ height: wordHeight, width: (wordHeight * WORD_WIDTH) / WORD_HEIGHT }}
      />
      <span className="sr-only">{label}</span>
    </span>
  );
}
