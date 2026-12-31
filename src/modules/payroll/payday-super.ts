/**
 * When super must reach the fund (ADR-100). Pure: tested on its own
 * (tests/unit/payday-super.test.ts). Dates are ISO strings (yyyy-mm-dd), amounts integer cents.
 *
 * From 1 July 2026 (Payday Super) each contribution must be received by the fund within 7
 * business days of payday, payday being day 0, or 20 business days for a new employee's first
 * contribution. Before then, super was due quarterly, 28 days after the quarter.
 *
 * Business days skip weekends and public holidays. Meroidea only skips the seven holidays every
 * state and territory keeps on the day itself (New Year's Day, Australia Day, Good Friday, Easter
 * Monday, Anzac Day, Christmas Day, Boxing Day). A state holiday or a substitute day can give one
 * more day; leaving it out can only make the date shown earlier, never later than the law's.
 */

export const PAYDAY_SUPER_START = '2026-07-01';
export const STANDARD_BUSINESS_DAYS = 7;
export const FIRST_CONTRIBUTION_BUSINESS_DAYS = 20;

const iso = (date: Date) => date.toISOString().slice(0, 10);
const utc = (value: string) => new Date(`${value}T00:00:00Z`);

export function addDays(value: string, days: number): string {
  const date = utc(value);
  date.setUTCDate(date.getUTCDate() + days);
  return iso(date);
}

/** Easter Sunday in the Gregorian calendar (the anonymous algorithm, Meeus/Jones/Butcher). */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The public holidays kept on the day in every state and territory. */
export function nationalHolidays(year: number): Set<string> {
  const easter = easterSunday(year);
  return new Set([
    `${year}-01-01`,
    `${year}-01-26`,
    addDays(easter, -2),
    addDays(easter, 1),
    `${year}-04-25`,
    `${year}-12-25`,
    `${year}-12-26`,
  ]);
}

/**
 * The national public holidays among these dates that the business has not listed. Pay follows the
 * business's own list, so a missing one is paid as an ordinary day; this is what lets us say so.
 */
export function unlistedHolidays(dates: Iterable<string>, listed: ReadonlySet<string>): string[] {
  return [...new Set(dates)]
    .filter((date) => !listed.has(date) && nationalHolidays(Number(date.slice(0, 4))).has(date))
    .sort();
}

export function isBusinessDay(value: string): boolean {
  const weekday = utc(value).getUTCDay();
  if (weekday === 0 || weekday === 6) return false;
  return !nationalHolidays(Number(value.slice(0, 4))).has(value);
}

/** The business day `days` business days after `value` (which is day 0). */
export function addBusinessDays(value: string, days: number): string {
  let date = value;
  let counted = 0;
  while (counted < days) {
    date = addDays(date, 1);
    if (isBusinessDay(date)) counted += 1;
  }
  return date;
}

export function nextBusinessDay(value: string): string {
  let date = value;
  while (!isBusinessDay(date)) date = addDays(date, 1);
  return date;
}

/** 28 days after the quarter a payday falls in, moved to the next business day. */
export function quarterlyDueDate(paymentDate: string): string {
  const year = Number(paymentDate.slice(0, 4));
  const month = Number(paymentDate.slice(5, 7));
  const quarterEndMonth = Math.ceil(month / 3) * 3;
  const dueMonth = quarterEndMonth + 1;
  const due =
    dueMonth > 12 ? `${year + 1}-01-28` : `${year}-${String(dueMonth).padStart(2, '0')}-28`;
  return nextBusinessDay(due);
}

export type DueRule = 'payday' | 'first_contribution' | 'quarterly';

/** When this payday's super must reach the fund, and under which rule. */
export function superDueDate(
  paymentDate: string,
  firstContribution: boolean,
): { due: string; rule: DueRule } {
  if (paymentDate < PAYDAY_SUPER_START) {
    return { due: quarterlyDueDate(paymentDate), rule: 'quarterly' };
  }
  if (firstContribution) {
    return {
      due: addBusinessDays(paymentDate, FIRST_CONTRIBUTION_BUSINESS_DAYS),
      rule: 'first_contribution',
    };
  }
  return { due: addBusinessDays(paymentDate, STANDARD_BUSINESS_DAYS), rule: 'payday' };
}

export type ContributionState =
  | 'paid_on_time'
  | 'paid_late'
  | 'awaiting_receipt'
  | 'due'
  | 'overdue'
  | 'part_paid'
  | 'part_paid_overdue';

/**
 * Where one payday's super is up to. Paid means fully covered by payments the fund has received;
 * it is on time when the last of them arrived by the due date.
 */
export function contributionState(input: {
  owedCents: number;
  /** Payments made against it, with the day the fund received each (null until confirmed). */
  payments: { cents: number; receivedOn: string | null }[];
  due: string;
  today: string;
}): { state: ContributionState; outstandingCents: number; lastReceived: string | null } {
  const paid = input.payments.reduce((total, payment) => total + payment.cents, 0);
  const outstanding = Math.max(input.owedCents - paid, 0);
  const received = input.payments.filter((payment) => payment.receivedOn !== null);
  const receivedCents = received.reduce((total, payment) => total + payment.cents, 0);
  const lastReceived = received.reduce<string | null>(
    (latest, payment) =>
      latest === null || (payment.receivedOn ?? '') > latest ? payment.receivedOn : latest,
    null,
  );
  const overdue = input.today > input.due;
  if (outstanding > 0) {
    if (paid === 0)
      return { state: overdue ? 'overdue' : 'due', outstandingCents: outstanding, lastReceived };
    return {
      state: overdue ? 'part_paid_overdue' : 'part_paid',
      outstandingCents: outstanding,
      lastReceived,
    };
  }
  if (receivedCents < input.owedCents) {
    return { state: 'awaiting_receipt', outstandingCents: 0, lastReceived };
  }
  return {
    state: lastReceived !== null && lastReceived > input.due ? 'paid_late' : 'paid_on_time',
    outstandingCents: 0,
    lastReceived,
  };
}

/** Business days from the due date to the day received (0 when on time). */
export function businessDaysLate(due: string, receivedOn: string): number {
  let late = 0;
  let date = due;
  while (date < receivedOn) {
    date = addDays(date, 1);
    if (isBusinessDay(date)) late += 1;
  }
  return late;
}
