import Link from 'next/link';

import { cn } from '@/lib/utils';

export type CountTone = 'primary' | 'info' | 'muted' | 'destructive' | 'chart-2' | 'chart-3';

export type CountItem = {
  key: string;
  label: string;
  count: number;
  href: string;
  active: boolean;
  tone?: CountTone;
};

const TONE_DOT: Record<CountTone, string> = {
  primary: 'bg-primary',
  info: 'bg-info',
  muted: 'bg-muted-foreground/40',
  destructive: 'bg-destructive',
  'chart-2': 'bg-chart-2',
  'chart-3': 'bg-chart-3',
};

/**
 * The shape of the population before anyone searches (docs/research/selma-analysis.md §4):
 * one chip per status with its count; clicking filters the list through the URL. Colour is a
 * small dot only — the label and number always carry the meaning.
 */
export function StatusCountBar({ items, label }: { items: CountItem[]; label: string }) {
  return (
    // On a phone the row scrolls sideways; the fade at its right edge shows there is more.
    <nav
      aria-label={label}
      data-keep-scroll={`counts-${label}`}
      className="-mx-4 -mb-3 overflow-x-auto [mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)] px-4 pt-1 pb-4 md:-mx-1 md:-mb-2 md:[mask-image:none] md:px-1 md:pt-1 md:pb-3"
    >
      <ul className="flex w-max gap-2 md:w-auto md:flex-wrap">
        {items.map((item) => (
          <li key={item.key}>
            <Link
              href={item.href}
              scroll={false}
              aria-current={item.active ? 'true' : undefined}
              className="choice-card flex min-w-28 flex-col gap-0.5 py-2 pr-9 pl-3.5 text-left"
            >
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span
                  aria-hidden
                  className={cn('size-1.5 rounded-full', TONE_DOT[item.tone ?? 'primary'])}
                />
                {item.label}
              </span>
              <span
                className={cn(
                  'text-lg leading-tight font-semibold tabular-nums',
                  item.active && 'text-primary',
                )}
              >
                {item.count.toLocaleString('en-AU')}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
