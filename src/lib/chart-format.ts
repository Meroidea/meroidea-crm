import { formatMoney } from '@/lib/format';

/** How a chart writes its numbers. Data, not a function, so a page can hand it to the browser. */
export type ChartFormat =
  { kind: 'count' } | { kind: 'money'; currency: string } | { kind: 'hours' } | { kind: 'rating' };

export function formatChartValue(value: number, format: ChartFormat, compact = false): string {
  switch (format.kind) {
    case 'money':
      return formatMoney(value.toFixed(2), format.currency, { compact });
    case 'hours':
      return `${value.toLocaleString('en-AU', { maximumFractionDigits: 1 })} h`;
    case 'rating':
      return value.toLocaleString('en-AU', { maximumFractionDigits: 1 });
    case 'count':
      return value.toLocaleString('en-AU', {
        notation: compact && value >= 10_000 ? 'compact' : 'standard',
        maximumFractionDigits: compact ? 1 : 2,
      });
  }
}

/** Round axis steps (1, 2, 2.5 or 5 times a power of ten) from zero to at least `max`. */
export function axisTicks(max: number, whole: boolean): number[] {
  if (max <= 0) return [0, 1];
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= rough) ?? 10 * power;
  const size = whole ? Math.max(1, Math.ceil(step)) : step;
  const count = Math.max(1, Math.ceil(max / size - 1e-9));
  return Array.from({ length: count + 1 }, (_, index) => Number((index * size).toPrecision(12)));
}
