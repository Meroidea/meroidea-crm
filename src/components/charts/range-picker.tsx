import Link from 'next/link';

import { ANALYTICS_RANGES, type RangeKey } from '@/lib/analytics-range';

/** The one period choice above an analytics page; everything below it follows. */
export function RangePicker({ path, current }: { path: string; current: RangeKey }) {
  return (
    <nav aria-label="Period" className="flex flex-wrap gap-2">
      {ANALYTICS_RANGES.map((range) => (
        <Link
          key={range.key}
          href={`${path}?range=${range.key}`}
          scroll={false}
          prefetch={false}
          aria-current={range.key === current ? 'true' : undefined}
          className="choice-chip px-3 py-1 text-sm"
        >
          {range.label}
        </Link>
      ))}
    </nav>
  );
}
