import { addDaysToDate, daysBetweenDates } from '@/lib/dates';

/**
 * The periods every analytics screen offers (ADR-149), and how their days are grouped for a chart.
 * Plain calendar dates throughout (YYYY-MM-DD), in whichever timezone the caller chose "today" in.
 */

export const ANALYTICS_RANGES = [
  { key: '7d', label: 'Last 7 days', before: 'the 7 days before' },
  { key: '30d', label: 'Last 30 days', before: 'the 30 days before' },
  { key: '90d', label: 'Last 90 days', before: 'the 90 days before' },
  { key: '12m', label: 'Last 12 months', before: 'the same months a year before' },
] as const;

export type RangeKey = (typeof ANALYTICS_RANGES)[number]['key'];
export type DateSpan = { from: string; to: string };

export type AnalyticsRange = DateSpan & {
  key: RangeKey;
  label: string;
  /** Reads after "than": "12% more than the 30 days before". */
  before: string;
  previous: DateSpan;
  /** One chart point per day, or per calendar month over a year. */
  bucket: 'day' | 'month';
};

const DAYS: Record<Exclude<RangeKey, '12m'>, number> = { '7d': 7, '30d': 30, '90d': 90 };

/** The first of the month, `months` away from the month of `date`. */
function monthStart(date: string, months: number): string {
  const [year, month] = date.split('-').map(Number);
  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1 + months, 1)).toISOString().slice(0, 10);
}

/** The same day a year earlier; 29 February becomes the 28th. */
function yearBefore(date: string): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(year - 1, month, 0)).getUTCDate();
  return new Date(Date.UTC(year - 1, month - 1, Math.min(day, last))).toISOString().slice(0, 10);
}

/** An unknown or missing key means the last 30 days. Every range ends today. */
export function resolveRange(key: string | undefined, today: string): AnalyticsRange {
  const choice = ANALYTICS_RANGES.find((range) => range.key === key) ?? ANALYTICS_RANGES[1];
  if (choice.key === '12m') {
    const from = monthStart(today, -11);
    return {
      ...choice,
      from,
      to: today,
      previous: { from: yearBefore(from), to: yearBefore(today) },
      bucket: 'month',
    };
  }
  const days = DAYS[choice.key];
  const from = addDaysToDate(today, 1 - days);
  return {
    ...choice,
    from,
    to: today,
    previous: { from: addDaysToDate(from, -days), to: addDaysToDate(from, -1) },
    bucket: 'day',
  };
}

export type DayValue = { day: string; value: number };
export type SeriesPoint = { key: string; label: string; value: number; previous: number | null };

const label = (key: string, bucket: AnalyticsRange['bucket']) =>
  new Intl.DateTimeFormat(
    'en-AU',
    bucket === 'month'
      ? { month: 'short', year: 'numeric', timeZone: 'UTC' }
      : { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' },
  ).format(new Date(`${key}T00:00:00Z`));

function bucketTotals(span: DateSpan, bucket: AnalyticsRange['bucket'], days: DayValue[]) {
  const totals = new Map<string, number>();
  const keyOf = (day: string) => (bucket === 'month' ? `${day.slice(0, 7)}-01` : day);
  for (let i = 0; i <= daysBetweenDates(span.from, span.to); i += 1) {
    totals.set(keyOf(addDaysToDate(span.from, i)), 0);
  }
  for (const { day, value } of days) {
    if (day < span.from || day > span.to) continue;
    const key = keyOf(day);
    totals.set(key, (totals.get(key) ?? 0) + value);
  }
  return [...totals.entries()];
}

/**
 * One point per bucket, empty ones included, beside the matching bucket of the period before.
 * `previous` null (nothing to compare with yet) leaves the comparison out, never at zero.
 */
export function buildSeries(
  range: AnalyticsRange,
  current: DayValue[],
  previous: DayValue[] | null,
): SeriesPoint[] {
  const before = previous ? bucketTotals(range.previous, range.bucket, previous) : null;
  return bucketTotals(range, range.bucket, current).map(([key, value], index) => ({
    key,
    label: label(key, range.bucket),
    value,
    previous: before ? (before[index]?.[1] ?? 0) : null,
  }));
}

export const sumDays = (days: DayValue[]) => days.reduce((total, day) => total + day.value, 0);

/** The change since the period before, in words. Null when there is nothing to compare with. */
export function describeChange(
  current: number,
  previous: number | null,
  before: string,
): { direction: 'up' | 'down' | 'same'; text: string } | null {
  if (previous === null) return null;
  if (current === previous) return { direction: 'same', text: `Same as ${before}` };
  const direction = current > previous ? 'up' : 'down';
  // A percentage of nothing means nothing.
  if (previous === 0) return { direction, text: `None in ${before}` };
  const percent = Math.round((Math.abs(current - previous) / Math.abs(previous)) * 100);
  const amount = percent === 0 ? 'Under 1%' : `${percent.toLocaleString('en-AU')}%`;
  return { direction, text: `${amount} ${direction === 'up' ? 'more' : 'less'} than ${before}` };
}
