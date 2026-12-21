import { z } from 'zod';

import { addDaysToDate, daysBetweenDates } from '@/lib/dates';
import { formatCalendarDate } from '@/lib/format';

import type { PeriodKind } from './catalog';

/**
 * Periods for the reports library (ADR-120): what a person can choose, the presets offered, and
 * the "previous cycle" a report is compared with. Plain calendar dates throughout (YYYY-MM-DD),
 * read in the business's own timezone by the queries; no instant arithmetic here.
 */

export type ResolvedPeriod =
  | { kind: 'range'; from: string; to: string }
  | { kind: 'as_at'; asAt: string }
  /** The Australian financial year starting 1 July of `year`. */
  | { kind: 'tax_year'; year: number }
  /** The FBT year starting 1 April of `year`. */
  | { kind: 'fbt_year'; year: number }
  | { kind: 'snapshot'; asAt: string };

const isoDate = z.iso.date().optional().catch(undefined);

/** A report's address: the period, its options, and whether to generate now. */
export const reportQuerySchema = z.object({
  from: isoDate,
  to: isoDate,
  asAt: isoDate,
  year: z.coerce.number().int().min(2000).max(2100).optional().catch(undefined),
  by: z.enum(['due', 'date']).optional().catch(undefined),
  basis: z.enum(['accrual', 'cash']).optional().catch(undefined),
  compare: z.literal('1').optional().catch(undefined),
  run: z.literal('1').optional().catch(undefined),
});
export type ReportQuery = z.output<typeof reportQuerySchema>;

/** The same, for a server action: strings only, every field optional. */
export const reportRequestSchema = z.object({
  key: z.string().trim().min(1).max(60),
  query: z.object({
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    asAt: z.iso.date().optional(),
    year: z.number().int().min(2000).max(2100).optional(),
    by: z.enum(['due', 'date']).optional(),
    basis: z.enum(['accrual', 'cash']).optional(),
  }),
});

/** Longest period a report may cover: five years and a day for leap years. */
export const MAX_RANGE_DAYS = 5 * 366;

const pad = (value: number) => String(value).padStart(2, '0');
const parts = (date: string) => date.split('-').map(Number) as [number, number, number];
const daysInMonth = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

export function startOfMonth(date: string): string {
  const [year, month] = parts(date);
  return `${year}-${pad(month)}-01`;
}

export function endOfMonth(date: string): string {
  const [year, month] = parts(date);
  return `${year}-${pad(month)}-${pad(daysInMonth(year, month))}`;
}

export const isMonthEnd = (date: string) => endOfMonth(date) === date;

/** Moves a date by whole months; a month end stays a month end, other days are clamped. */
export function addMonths(date: string, months: number): string {
  const [year, month, day] = parts(date);
  const index = year * 12 + (month - 1) + months;
  const newYear = Math.floor(index / 12);
  const newMonth = (index % 12) + 1;
  const last = daysInMonth(newYear, newMonth);
  const newDay = day === daysInMonth(year, month) ? last : Math.min(day, last);
  return `${newYear}-${pad(newMonth)}-${pad(newDay)}`;
}

/** Whole calendar months a period touches: 1 Jul to 30 Sep is 3. */
function monthsSpanned(from: string, to: string): number {
  const [fromYear, fromMonth] = parts(from);
  const [toYear, toMonth] = parts(to);
  return (toYear - fromYear) * 12 + (toMonth - fromMonth) + 1;
}

export function financialYearStartOf(date: string, startMonth: number): string {
  const [year, month] = parts(date);
  return `${month >= startMonth ? year : year - 1}-${pad(startMonth)}-01`;
}

export function quarterStartOf(date: string): string {
  const [year, month] = parts(date);
  return `${year}-${pad(Math.floor((month - 1) / 3) * 3 + 1)}-01`;
}

/** The financial year (1 July) or FBT year (1 April) a day falls in, by its starting year. */
export function yearStarting(date: string, startMonth: number): number {
  const [year, month] = parts(date);
  return month >= startMonth ? year : year - 1;
}

export type PeriodPreset = { key: string; label: string; query: Partial<ReportQuery> };

/** The presets offered for a kind of period, worked out from today. */
export function periodPresets(
  kind: PeriodKind,
  today: string,
  fyStartMonth: number,
): PeriodPreset[] {
  if (kind === 'range') {
    const month = startOfMonth(today);
    const lastMonth = addMonths(month, -1);
    const quarter = quarterStartOf(today);
    const lastQuarter = addMonths(quarter, -3);
    const year = financialYearStartOf(today, fyStartMonth);
    const lastYear = addMonths(year, -12);
    return [
      { key: 'this_month', label: 'This month', query: { from: month, to: today } },
      {
        key: 'last_month',
        label: 'Last month',
        query: { from: lastMonth, to: endOfMonth(lastMonth) },
      },
      { key: 'this_quarter', label: 'This quarter', query: { from: quarter, to: today } },
      {
        key: 'last_quarter',
        label: 'Last quarter',
        query: { from: lastQuarter, to: addDaysToDate(quarter, -1) },
      },
      { key: 'this_year', label: 'This financial year', query: { from: year, to: today } },
      {
        key: 'last_year',
        label: 'Last financial year',
        query: { from: lastYear, to: addDaysToDate(year, -1) },
      },
    ];
  }
  if (kind === 'as_at') {
    const month = startOfMonth(today);
    const quarter = quarterStartOf(today);
    const year = financialYearStartOf(today, fyStartMonth);
    return [
      { key: 'today', label: 'Today', query: { asAt: today } },
      {
        key: 'end_last_month',
        label: 'End of last month',
        query: { asAt: addDaysToDate(month, -1) },
      },
      {
        key: 'end_last_quarter',
        label: 'End of last quarter',
        query: { asAt: addDaysToDate(quarter, -1) },
      },
      {
        key: 'end_last_year',
        label: 'End of last financial year',
        query: { asAt: addDaysToDate(year, -1) },
      },
    ];
  }
  if (kind === 'tax_year' || kind === 'fbt_year') {
    const current = yearStarting(today, kind === 'tax_year' ? 7 : 4);
    return [0, 1, 2, 3, 4].map((back) => ({
      key: `year_${current - back}`,
      label: yearLabel(kind, current - back),
      query: { year: current - back },
    }));
  }
  return [];
}

function yearLabel(kind: 'tax_year' | 'fbt_year', year: number): string {
  const short = `${year}–${String((year + 1) % 100).padStart(2, '0')}`;
  return kind === 'tax_year' ? `Financial year ${short}` : `FBT year ${short}`;
}

/** What a report shows when nothing was chosen yet. */
export function defaultPeriod(
  kind: PeriodKind,
  today: string,
  fyStartMonth: number,
  reportKey: string,
): ResolvedPeriod {
  switch (kind) {
    case 'range':
      // Statements are usually read for the year so far; activity reports for the month.
      return ['profit-and-loss', 'cash-flow'].includes(reportKey)
        ? { kind, from: financialYearStartOf(today, fyStartMonth), to: today }
        : { kind, from: startOfMonth(today), to: today };
    case 'as_at':
      return { kind, asAt: today };
    case 'tax_year':
      // The report most often prepared is last year's, due in August.
      return { kind, year: yearStarting(today, 7) - 1 };
    case 'fbt_year':
      return { kind, year: yearStarting(today, 4) };
    case 'snapshot':
      return { kind, asAt: today };
  }
}

/**
 * The period the address asks for, or the default with a reason when it asks for something that
 * cannot be run (a start after the end, more than five years).
 */
export function resolvePeriod(
  kind: PeriodKind,
  query: Partial<ReportQuery>,
  today: string,
  fyStartMonth: number,
  reportKey: string,
): { period: ResolvedPeriod; problem: string | null } {
  const fallback = defaultPeriod(kind, today, fyStartMonth, reportKey);
  switch (kind) {
    case 'range': {
      if (!query.from && !query.to) return { period: fallback, problem: null };
      const to = query.to ?? today;
      const from = query.from ?? (fallback.kind === 'range' ? fallback.from : to);
      if (from > to) return { period: fallback, problem: 'The start date is after the end date.' };
      if (daysBetweenDates(from, to) > MAX_RANGE_DAYS) {
        return { period: fallback, problem: 'Choose a period of five years or less.' };
      }
      return { period: { kind, from, to }, problem: null };
    }
    case 'as_at':
      return { period: query.asAt ? { kind, asAt: query.asAt } : fallback, problem: null };
    case 'tax_year':
    case 'fbt_year':
      return { period: query.year ? { kind, year: query.year } : fallback, problem: null };
    case 'snapshot':
      return { period: { kind, asAt: today }, problem: null };
  }
}

/**
 * The cycle before, to compare with:
 * - whole months (a month, a quarter, a year) → the same number of months just before;
 * - a period to date from the first of a month → the same part of the month, quarter or
 *   financial year before;
 * - any other range → the same number of days just before;
 * - a day → the financial year, quarter or month end before when it is one, else the same day
 *   a month earlier;
 * - a tax or FBT year → the year before. A snapshot has nothing to compare with.
 */
export function previousPeriod(
  period: ResolvedPeriod,
  fyStartMonth: number,
): ResolvedPeriod | null {
  switch (period.kind) {
    case 'range': {
      const { from, to } = period;
      const startsMonth = from.endsWith('-01');
      const months = monthsSpanned(from, to);
      if (startsMonth && isMonthEnd(to)) {
        return { kind: 'range', from: addMonths(from, -months), to: addDaysToDate(from, -1) };
      }
      if (startsMonth) {
        const startsYear = parts(from)[1] === fyStartMonth;
        const shift =
          startsYear && months > 3
            ? Math.max(12, months)
            : months <= 1
              ? 1
              : months <= 3
                ? 3
                : months <= 6
                  ? 6
                  : Math.max(12, months);
        return { kind: 'range', from: addMonths(from, -shift), to: addMonths(to, -shift) };
      }
      const days = daysBetweenDates(from, to) + 1;
      const previousTo = addDaysToDate(from, -1);
      return { kind: 'range', from: addDaysToDate(previousTo, -(days - 1)), to: previousTo };
    }
    case 'as_at': {
      const { asAt } = period;
      if (!isMonthEnd(asAt)) return { kind: 'as_at', asAt: addMonths(asAt, -1) };
      const month = parts(asAt)[1];
      const yearEndMonth = fyStartMonth === 1 ? 12 : fyStartMonth - 1;
      const back = month === yearEndMonth ? 12 : month % 3 === 0 ? 3 : 1;
      return { kind: 'as_at', asAt: addMonths(asAt, -back) };
    }
    case 'tax_year':
    case 'fbt_year':
      return { kind: period.kind, year: period.year - 1 };
    case 'snapshot':
      return null;
  }
}

/** Dates a period covers, for queries that need a range (tax and FBT years). */
export function periodDates(period: ResolvedPeriod): { from: string; to: string } {
  switch (period.kind) {
    case 'range':
      return { from: period.from, to: period.to };
    case 'as_at':
    case 'snapshot':
      return { from: period.asAt, to: period.asAt };
    case 'tax_year':
      return { from: `${period.year}-07-01`, to: `${period.year + 1}-06-30` };
    case 'fbt_year':
      return { from: `${period.year}-04-01`, to: `${period.year + 1}-03-31` };
  }
}

export function periodLabel(period: ResolvedPeriod): string {
  switch (period.kind) {
    case 'range':
      return `${formatCalendarDate(period.from)} to ${formatCalendarDate(period.to)}`;
    case 'as_at':
    case 'snapshot':
      return `As at ${formatCalendarDate(period.asAt)}`;
    case 'tax_year':
    case 'fbt_year': {
      const { from, to } = periodDates(period);
      return `${yearLabel(period.kind, period.year)} (${formatCalendarDate(from)} to ${formatCalendarDate(to)})`;
    }
  }
}

/** The period as address parameters, so a report can be linked, downloaded or re-run. */
export function periodQuery(period: ResolvedPeriod): Record<string, string> {
  switch (period.kind) {
    case 'range':
      return { from: period.from, to: period.to };
    case 'as_at':
      return { asAt: period.asAt };
    case 'tax_year':
    case 'fbt_year':
      return { year: String(period.year) };
    case 'snapshot':
      return {};
  }
}

/** A short, file-safe description of the period, for file names. */
export function periodSlug(period: ResolvedPeriod): string {
  switch (period.kind) {
    case 'range':
      return `${period.from}-to-${period.to}`;
    case 'as_at':
    case 'snapshot':
      return `as-at-${period.asAt}`;
    case 'tax_year':
    case 'fbt_year':
      return `${period.year}-${period.year + 1}`;
  }
}
