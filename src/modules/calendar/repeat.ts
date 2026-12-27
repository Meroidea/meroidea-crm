import { addDaysToDate, daysBetweenDates } from '@/lib/dates';

import type { Repeats } from './schemas';

/** `months` later on the same day, or the month's last day when it is shorter (31 Jan, 29 Feb). */
export function addMonthsToDate(date: string, months: number): string {
  const [year = 1970, month = 1, day = 1] = date.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay)))
    .toISOString()
    .slice(0, 10);
}

const monthNumber = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));

/**
 * The days a date falls on between `from` and `to`, both included. Each repeat is counted from the
 * first one, so a monthly date on the 31st comes back to the 31st after a shorter month.
 */
export function occurrencesBetween(
  entry: { startsOn: string; endsOn: string; repeats: Repeats; repeatsUntil: string | null },
  from: string,
  to: string,
): { startsOn: string; endsOn: string }[] {
  const span = daysBetweenDates(entry.startsOn, entry.endsOn);
  if (entry.repeats === 'none') {
    return entry.startsOn <= to && entry.endsOn >= from
      ? [{ startsOn: entry.startsOn, endsOn: entry.endsOn }]
      : [];
  }
  const days = entry.repeats === 'weekly' ? 7 : entry.repeats === 'fortnightly' ? 14 : null;
  const months = entry.repeats === 'yearly' ? 12 : 1;
  const nth = (n: number) =>
    days ? addDaysToDate(entry.startsOn, n * days) : addMonthsToDate(entry.startsOn, n * months);

  // The earliest repeat that could still be going on `from`, with one to spare.
  const earliest = addDaysToDate(from, -span);
  const passed = days
    ? daysBetweenDates(entry.startsOn, earliest) / days
    : (monthNumber(earliest) - monthNumber(entry.startsOn)) / months;
  const found: { startsOn: string; endsOn: string }[] = [];
  for (let n = Math.max(0, Math.floor(passed) - 1); ; n += 1) {
    const startsOn = nth(n);
    if (startsOn > to || (entry.repeatsUntil && startsOn > entry.repeatsUntil)) return found;
    const endsOn = addDaysToDate(startsOn, span);
    if (endsOn >= from) found.push({ startsOn, endsOn });
  }
}

/** A birthday between two days, once for each year they touch. 29 February falls on the 28th. */
export function birthdaysBetween(month: number, day: number, from: string, to: string): string[] {
  const found: string[] = [];
  for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year += 1) {
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const date = new Date(Date.UTC(year, month - 1, Math.min(day, lastDay)))
      .toISOString()
      .slice(0, 10);
    if (date >= from && date <= to) found.push(date);
  }
  return found;
}
