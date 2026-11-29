/**
 * The Business Activity Statement (ADR-095): periods, due dates and every label, worked out from
 * the ledger. Pure: no database, no clock, so each rule is tested on its own (tests/unit/bas.test.ts).
 *
 * Rules, from the ATO's instructions:
 * - G1 is total sales including GST, with GST-free (G3), export (G2) and input taxed (G4) sales
 *   inside it. G10 and G11 are capital and other purchases including GST. Wages, super, loans,
 *   drawings and anything coded "BAS excluded" are not on the BAS at all.
 * - 1A and 1B are the GST actually recorded on each line (the ATO's "accounts method"), plus any
 *   adjustments typed on the statement. The calculation worksheet (G9 = G8 / 11, G20 = G19 / 11)
 *   is shown beside them so a difference stands out.
 * - Cash basis: GST belongs to the period the money is received or paid, and only to the extent of
 *   what was paid. Accrual basis: the period of the invoice or bill.
 * - Every label is whole dollars with the cents left out, never rounded up, and never negative:
 *   GST on sales below nothing is GST the ATO owes back, so it moves to 1B (and the reverse).
 * - 8A = 1A + 1C + 1E + 4 + 5A + 6A + 7 + 7C; 8B = 1B + 1D + 1F + 5B + 6B + 7D; 9 = 8A − 8B
 *   (BAS form A, NAT 4189-09.2025, prints the 1A + 4 + 5A + 7 and 1B + 5B part of this).
 *
 * Amounts are whole cents in `bigint` throughout (rules/coding-standards.md).
 */
import { formatCents, toCents } from './money';
import type { AccountType, TaxAppliesTo, TaxKind } from './packs';

export type GstFrequency = 'monthly' | 'quarterly' | 'annual';
export type GstBasis = 'accrual' | 'cash';
/** Simpler BAS (G1, 1A, 1B) is the default under $10 million GST turnover. */
export type ReportingMethod = 'simpler' | 'full';

export const GST_FREQUENCY_LABELS: Record<GstFrequency, string> = {
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  annual: 'Annually',
};
export const GST_BASIS_LABELS: Record<GstBasis, string> = {
  accrual: 'Accrual (when invoiced or billed)',
  cash: 'Cash (when paid)',
};
export const REPORTING_METHOD_LABELS: Record<ReportingMethod, string> = {
  simpler: 'Simpler BAS (G1, 1A, 1B)',
  full: 'Full reporting (G1, G2, G3, G10, G11, 1A, 1B)',
};

// ---------------------------------------------------------------------------------------------
// Calendar dates as "YYYY-MM-DD" strings, worked in UTC so a server's timezone never moves a day.

const pad = (value: number, length = 2) => String(value).padStart(length, '0');
const ymd = (year: number, month: number, day: number) =>
  `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
const parts = (date: string) => {
  const [year = 1970, month = 1, day = 1] = date.split('-').map(Number);
  return { year, month, day };
};

/** The last day of a month: 28, 29, 30 or 31. */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** A month later or earlier, kept inside the year: (2026, 13) is January 2027. */
function shiftMonth(year: number, month: number, by: number): { year: number; month: number } {
  const index = year * 12 + (month - 1) + by;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

export function addDays(date: string, days: number): string {
  const { year, month, day } = parts(date);
  const value = new Date(Date.UTC(year, month - 1, day + days));
  return ymd(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
}

/** A due date on a Saturday or Sunday moves to the Monday after, as the ATO allows. */
export function nextBusinessDay(date: string): string {
  const { year, month, day } = parts(date);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  if (weekday === 6) return addDays(date, 2);
  if (weekday === 0) return addDays(date, 1);
  return date;
}

// ---------------------------------------------------------------------------------------------
// Periods and due dates

export type BasPeriod = {
  /** "2026-07-01_2026-09-30": stable, and safe in a URL. */
  key: string;
  start: string;
  end: string;
  label: string;
  frequency: GstFrequency;
  dueDate: string;
};

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export function periodKey(start: string, end: string): string {
  return `${start}_${end}`;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** "2026-07-01_2026-09-30" → its two dates, or null for anything else. */
export function parsePeriodKey(key: string): { start: string; end: string } | null {
  const [start = '', end = '', extra] = key.split('_');
  if (extra !== undefined || !DATE.test(start) || !DATE.test(end) || start > end) return null;
  return { start, end };
}

/**
 * When a statement is due. Self-lodged: monthly on the 21st of the next month; quarterly on
 * 28 October, 28 February, 28 April and 28 July; an annual GST return with the income tax
 * return, 31 October. Through a registered agent lodging electronically, the agent lodgment
 * program's later dates apply (25 November, 26 May, 25 August; 28 February has no extension;
 * a December monthly statement is due 21 February). A weekend moves to the Monday after.
 * The ATO's own notice is the last word; this is what the business plans against.
 */
export function basDueDate(
  frequency: GstFrequency,
  end: string,
  options: { agent?: boolean } = {},
): string {
  const { year, month } = parts(end);
  if (frequency === 'monthly') {
    const next = shiftMonth(year, month, options.agent && month === 12 ? 2 : 1);
    return nextBusinessDay(ymd(next.year, next.month, 21));
  }
  if (frequency === 'annual') {
    // The income tax return's usual self-lodged date, after the year ends.
    const dueYear = month >= 11 ? year + 1 : year;
    return nextBusinessDay(ymd(dueYear, 10, 31));
  }
  const quarterEnd = month;
  const self: Record<number, { month: number; day: number; years: number }> = {
    9: { month: 10, day: 28, years: 0 },
    12: { month: 2, day: 28, years: 1 },
    3: { month: 4, day: 28, years: 0 },
    6: { month: 7, day: 28, years: 0 },
  };
  const agent: Record<number, { month: number; day: number; years: number }> = {
    9: { month: 11, day: 25, years: 0 },
    12: { month: 2, day: 28, years: 1 },
    3: { month: 5, day: 26, years: 0 },
    6: { month: 8, day: 25, years: 0 },
  };
  const rule = (options.agent ? agent : self)[quarterEnd];
  if (!rule) throw new Error('A quarter ends in March, June, September or December.');
  return nextBusinessDay(ymd(year + rule.years, rule.month, rule.day));
}

function periodLabel(frequency: GstFrequency, start: string, end: string): string {
  const s = parts(start);
  const e = parts(end);
  if (frequency === 'monthly') return `${MONTH_SHORT[s.month - 1]} ${s.year}`;
  if (frequency === 'quarterly') {
    return `${MONTH_SHORT[s.month - 1]}–${MONTH_SHORT[e.month - 1]} ${e.year}`;
  }
  return `Year to ${pad(e.day)} ${MONTH_SHORT[e.month - 1]} ${e.year}`;
}

/**
 * The period a day falls in. Quarters are the ATO's calendar quarters (July–September, …); a
 * year is the business's financial year (July–June in Australia).
 */
export function periodContaining(
  date: string,
  frequency: GstFrequency,
  financialYearStartMonth: number,
  options: { agent?: boolean } = {},
): BasPeriod {
  const { year, month } = parts(date);
  let startYear = year;
  let startMonth = month;
  let length = 1;
  if (frequency === 'quarterly') {
    startMonth = month - ((month - 1) % 3);
    length = 3;
  } else if (frequency === 'annual') {
    startMonth = financialYearStartMonth;
    startYear = month >= financialYearStartMonth ? year : year - 1;
    length = 12;
  }
  const last = shiftMonth(startYear, startMonth, length - 1);
  const start = ymd(startYear, startMonth, 1);
  const end = ymd(last.year, last.month, daysInMonth(last.year, last.month));
  return {
    key: periodKey(start, end),
    start,
    end,
    label: periodLabel(frequency, start, end),
    frequency,
    dueDate: basDueDate(frequency, end, options),
  };
}

/** Every period from the one holding `from` to the one holding `to`, newest first. */
export function periodsBetween(
  from: string,
  to: string,
  frequency: GstFrequency,
  financialYearStartMonth: number,
  options: { agent?: boolean; limit?: number } = {},
): BasPeriod[] {
  const periods: BasPeriod[] = [];
  let cursor = periodContaining(to, frequency, financialYearStartMonth, options);
  const limit = options.limit ?? 60;
  while (cursor.end >= from && periods.length < limit) {
    periods.push(cursor);
    cursor = periodContaining(
      addDays(cursor.start, -1),
      frequency,
      financialYearStartMonth,
      options,
    );
  }
  return periods;
}

/** Whether a period is one the business could have lodged for this frequency (no odd ranges). */
export function isPeriodFor(
  start: string,
  end: string,
  frequency: GstFrequency,
  financialYearStartMonth: number,
): boolean {
  const period = periodContaining(start, frequency, financialYearStartMonth);
  return period.start === start && period.end === end;
}

// ---------------------------------------------------------------------------------------------
// Which statement reports what (ADR-101)

export type WithholdingFrequency = 'monthly' | 'quarterly';
export type InstalmentFrequency = 'monthly' | 'quarterly';
/** A BAS reports GST (with whatever else is due); an IAS reports withholding and instalments only. */
export type StatementForm = 'bas' | 'ias';

/** What the ATO calls a statement: a BAS, an annual GST return or an IAS. */
export function statementName(form: StatementForm, frequency: GstFrequency): string {
  if (form === 'ias') return 'IAS';
  return frequency === 'annual' ? 'Annual GST return' : 'BAS';
}

export const WITHHOLDING_FREQUENCY_LABELS: Record<WithholdingFrequency, string> = {
  monthly: 'Monthly (medium withholder: $25,001 to $1 million a year)',
  quarterly: 'Quarterly (small withholder: $25,000 or less a year)',
};

export type ScheduleSettings = {
  gstRegistered: boolean;
  gstFrequency: GstFrequency;
  paygWithholding: boolean;
  /** Null: monthly with monthly GST, otherwise quarterly. */
  withholdingFrequency: WithholdingFrequency | null;
  paygInstalments: 'none' | 'amount' | 'rate';
  instalmentFrequency: InstalmentFrequency;
  fbtInstalments: boolean;
};

export type Statement = BasPeriod & {
  form: StatementForm;
  /** GST for the whole statement period. */
  gst: boolean;
  /** PAYG withholding from this day to the end of the statement; null when not on it. */
  withholdingFrom: string | null;
  /** PAYG instalment labels (T1–T11, 5A, 5B) are on it. */
  instalments: boolean;
  /** FBT instalment labels (6A, 6B) are on it. */
  fbt: boolean;
};

/** How often withholding is reported: monthly GST always takes it monthly. */
export function effectiveWithholdingFrequency(
  settings: Pick<
    ScheduleSettings,
    'gstRegistered' | 'gstFrequency' | 'paygWithholding' | 'withholdingFrequency'
  >,
): WithholdingFrequency | null {
  if (!settings.paygWithholding) return null;
  if (settings.gstRegistered && settings.gstFrequency === 'monthly') return 'monthly';
  return settings.withholdingFrequency ?? 'quarterly';
}

function monthBounds(year: number, month: number) {
  return { start: ymd(year, month, 1), end: ymd(year, month, daysInMonth(year, month)) };
}

function quarterStart(year: number, month: number) {
  return ymd(year, month - ((month - 1) % 3), 1);
}

/**
 * The statements that end in one calendar month. Each obligation is due in the month its own
 * period ends: monthly ones every month, quarterly ones in March, June, September and December.
 * With GST due, the statement is a BAS for the GST period; otherwise an IAS covering the longest
 * period due. So a quarterly GST reporter who withholds monthly lodges an IAS for the first two
 * months of each quarter and a BAS for the third, carrying the quarter's GST and that month's
 * withholding. An annual GST return stands on its own, ending with the financial year.
 */
export function statementsEndingIn(
  year: number,
  month: number,
  settings: ScheduleSettings,
  financialYearStartMonth: number,
  options: { agent?: boolean } = {},
): Statement[] {
  const quarterEnd = month % 3 === 0;
  const thisMonth = monthBounds(year, month);
  const quarter = { start: quarterStart(year, month), end: thisMonth.end };
  const statements: Statement[] = [];
  const g = settings.gstRegistered ? settings.gstFrequency : null;
  const w = effectiveWithholdingFrequency(settings);
  const i = settings.paygInstalments === 'none' ? null : settings.instalmentFrequency;
  const due = (frequency: 'monthly' | 'quarterly' | null) =>
    frequency === 'monthly' || (frequency === 'quarterly' && quarterEnd);

  if (g === 'annual') {
    const yearEnd = shiftMonth(year, financialYearStartMonth, -1);
    if (yearEnd.month === month) {
      const period = periodContaining(thisMonth.start, 'annual', financialYearStartMonth, options);
      statements.push({
        ...period,
        form: 'bas',
        gst: true,
        withholdingFrom: null,
        instalments: false,
        fbt: false,
      });
    }
  }
  const gstDue = g === 'monthly' || g === 'quarterly' ? due(g) : false;
  const wDue = due(w);
  const iDue = due(i);
  const fbtDue = settings.fbtInstalments && quarterEnd;
  if (!gstDue && !wDue && !iDue && !fbtDue) return statements;

  let range: { start: string; end: string };
  if (gstDue) range = g === 'monthly' ? thisMonth : quarter;
  else {
    const quarterly = (wDue && w === 'quarterly') || (iDue && i === 'quarterly') || fbtDue;
    range = quarterly ? quarter : thisMonth;
  }
  const frequency: GstFrequency = range.start === thisMonth.start ? 'monthly' : 'quarterly';
  statements.push({
    key: periodKey(range.start, range.end),
    start: range.start,
    end: range.end,
    label: periodLabel(frequency, range.start, range.end),
    frequency,
    dueDate: basDueDate(frequency, range.end, options),
    form: gstDue ? 'bas' : 'ias',
    gst: gstDue,
    withholdingFrom: wDue ? (w === 'monthly' ? thisMonth.start : quarter.start) : null,
    instalments: iDue,
    fbt: fbtDue,
  });
  return statements;
}

/** Every statement ending from the month holding `from` to the month holding `to`, newest first. */
export function statementsBetween(
  from: string,
  to: string,
  settings: ScheduleSettings,
  financialYearStartMonth: number,
  options: { agent?: boolean; limit?: number } = {},
): Statement[] {
  const result: Statement[] = [];
  const limit = options.limit ?? 60;
  const start = parts(from);
  let cursor = parts(to);
  while (
    (cursor.year > start.year || (cursor.year === start.year && cursor.month >= start.month)) &&
    result.length < limit
  ) {
    const ending = statementsEndingIn(
      cursor.year,
      cursor.month,
      settings,
      financialYearStartMonth,
      options,
    );
    // Newest first: when two end in the same month, the shorter one (an IAS beside the annual
    // GST return) began later.
    result.push(...ending.sort((a, b) => (a.start > b.start ? -1 : 1)));
    const previous = shiftMonth(cursor.year, cursor.month, -1);
    cursor = { year: previous.year, month: previous.month, day: 1 };
  }
  return result.slice(0, limit);
}

/** The statement with exactly this period under these settings, or null. */
export function statementFor(
  start: string,
  end: string,
  settings: ScheduleSettings,
  financialYearStartMonth: number,
  options: { agent?: boolean } = {},
): Statement | null {
  const { year, month } = parts(end);
  return (
    statementsEndingIn(year, month, settings, financialYearStartMonth, options).find(
      (statement) => statement.start === start && statement.end === end,
    ) ?? null
  );
}

// ---------------------------------------------------------------------------------------------
// Signed cents

/** Division rounded half away from zero, for signed amounts (GST on a refund rounds like a sale). */
export function divideRounded(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) throw new Error('division by zero');
  const negative = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  const result = (n * 2n + d) / (d * 2n);
  return negative ? -result : result;
}

/** Whole dollars with the cents left out (towards zero), the way every BAS label is reported. */
export function wholeDollars(cents: bigint): bigint {
  return cents / 100n;
}

// ---------------------------------------------------------------------------------------------
// What goes into a statement

/**
 * One taxed line as the statement sees it. `net` and `tax` are signed so that a credit is
 * positive: a sale (income credited) is positive, a purchase (expense debited) is negative, and a
 * credit note or reversal carries the opposite sign of what it undoes.
 */
export type BasItem = {
  entryId: string;
  entryNumber: number;
  date: string;
  description: string;
  /** Earlier than the period, entered after the last statement was lodged (ADR-095). */
  late: boolean;
  accountId: string;
  accountCode: string;
  accountName: string;
  accountType: AccountType;
  taxCodeId: string | null;
  taxCode: string | null;
  taxKind: TaxKind | null;
  taxAppliesTo: TaxAppliesTo | null;
  /** Percent, such as "10.00". */
  taxRate: string | null;
  /** The account's usual tax code, to notice a line coded differently. */
  accountUsualKind?: TaxKind | null;
  accountUsualRate?: string | null;
  net: bigint;
  tax: bigint;
};

/** A ledger line in the shape the database returns it, before signs are worked out. */
export type LedgerTaxLine = Omit<BasItem, 'net' | 'tax'> & {
  debit: string;
  credit: string;
  taxAmount: string | null;
};

/** Debits and credits to a signed net and tax: the tax follows the side its line is on. */
export function itemFromLedgerLine(line: LedgerTaxLine): BasItem {
  const { debit, credit, taxAmount, ...rest } = line;
  const net = toCents(credit) - toCents(debit);
  const tax = toCents(taxAmount);
  return { ...rest, net, tax: net < 0n ? -tax : tax };
}

export type GLabel =
  'G1' | 'G2' | 'G3' | 'G4' | 'G10' | 'G11' | 'G13' | 'G14' | 'excluded' | 'uncoded';

export type ClassifiedItem = BasItem & {
  side: 'sales' | 'purchases' | 'none';
  /** The labels this line adds to (a GST-free sale is in G1 and G3). */
  labels: GLabel[];
  /** Including GST, on the line's own side: a sale or a purchase is positive. */
  gross: bigint;
  /** GST on the line's own side: GST on a sale or on a purchase is positive. */
  gst: bigint;
};

/** Accounts whose lines belong on a statement when they have no tax code. */
const REPORTABLE_TYPES: ReadonlySet<AccountType> = new Set(['income', 'expense']);

/**
 * Which side and labels a line belongs to. The tax code decides: a sales code is a sale and a
 * purchases code a purchase. A code for both (input taxed, BAS excluded) follows the account:
 * income is a sale, anything else a purchase.
 */
export function classifyItem(item: BasItem): ClassifiedItem {
  if (!item.taxCodeId || !item.taxKind) {
    // Not on the statement; the amount is kept so the person sees what was left off.
    return {
      ...item,
      side: 'none',
      labels: [REPORTABLE_TYPES.has(item.accountType) ? 'uncoded' : 'excluded'],
      gross: item.net < 0n ? -item.net : item.net,
      gst: 0n,
    };
  }
  if (item.taxKind === 'out_of_scope') {
    return { ...item, side: 'none', labels: ['excluded'], gross: 0n, gst: 0n };
  }
  const side: 'sales' | 'purchases' =
    item.taxAppliesTo === 'sales'
      ? 'sales'
      : item.taxAppliesTo === 'purchases'
        ? 'purchases'
        : item.accountType === 'income'
          ? 'sales'
          : 'purchases';
  const sign = side === 'sales' ? 1n : -1n;
  const net = item.net * sign;
  const gst = item.tax * sign;
  const gross = net + gst;
  const zeroRated = (item.taxRate ?? '0').replace(/[.0]/g, '') === '';

  let labels: GLabel[];
  if (side === 'sales') {
    switch (item.taxKind) {
      case 'export':
        labels = ['G1', 'G2'];
        break;
      case 'gst_free':
        labels = ['G1', 'G3'];
        break;
      case 'input_taxed':
        labels = ['G1', 'G4'];
        break;
      default:
        labels = zeroRated ? ['G1', 'G3'] : ['G1'];
    }
  } else {
    switch (item.taxKind) {
      case 'capital':
        labels = zeroRated ? ['G10', 'G14'] : ['G10'];
        break;
      case 'gst_free':
      case 'export':
        labels = ['G11', 'G14'];
        break;
      case 'input_taxed':
        // No GST in the price. G13 (purchases for making input taxed sales) needs an
        // apportionment only the business can make, so it is typed on the statement.
        labels = ['G11', 'G14'];
        break;
      default:
        labels = zeroRated ? ['G11', 'G14'] : ['G11'];
    }
  }
  return { ...item, side, labels, gross, gst };
}

// ---------------------------------------------------------------------------------------------
// Cash basis: GST follows the money

export type CashDocumentLine = {
  accountId: string;
  accountCode: string;
  accountName: string;
  accountType: AccountType;
  taxCodeId: string | null;
  taxCode: string | null;
  taxKind: TaxKind | null;
  taxAppliesTo: TaxAppliesTo | null;
  taxRate: string | null;
  accountUsualKind?: TaxKind | null;
  accountUsualRate?: string | null;
  /** Credit-positive, like BasItem: an invoice line is positive, a bill line negative. */
  net: bigint;
  tax: bigint;
};

/** One payment (or its reversal) against one invoice or bill, from the ledger. */
export type CashSettlement = {
  entryId: string;
  entryNumber: number;
  date: string;
  description: string;
  late: boolean;
  /** −1 for the reversal of a voided payment. */
  sign: 1n | -1n;
  /** How much of this payment went to this document. */
  allocated: bigint;
  /** The document's lines, less any live credit notes, so payments add up to what was owed. */
  lines: CashDocumentLine[];
};

/**
 * The part of a document a payment settles, line by line. Each line's share of the payment is
 * in proportion to its share of the document, with the cents left over given to the largest
 * remainders so the shares add up to the payment exactly. The GST in each share is the line's
 * GST in the same proportion, rounded to the cent.
 */
export function attributeSettlement(settlement: CashSettlement): BasItem[] {
  // A credit note on the same account and code as the line it reduces is merged with it first,
  // so the share of GST is worked out once, on what is actually owed, rather than rounded twice.
  const merged = new Map<string, CashDocumentLine>();
  for (const line of settlement.lines) {
    const key = `${line.accountId}|${line.taxCodeId ?? ''}`;
    const existing = merged.get(key);
    if (existing)
      merged.set(key, { ...existing, net: existing.net + line.net, tax: existing.tax + line.tax });
    else merged.set(key, { ...line });
  }
  const lines = [...merged.values()].filter((line) => line.net + line.tax !== 0n);
  // An invoice's lines add up positive and a bill's negative; credit notes go the other way.
  const signed = lines.reduce((sum, line) => sum + line.net + line.tax, 0n);
  if (signed === 0n || settlement.allocated <= 0n) return [];
  const dir = signed < 0n ? -1n : 1n;
  const docTotal = signed * dir;
  const allocated = settlement.allocated > docTotal ? docTotal : settlement.allocated;

  const rows = lines.map((line) => {
    const gross = (line.net + line.tax) * dir;
    const scaled = gross * allocated;
    const floor = scaled >= 0n ? scaled / docTotal : -((-scaled + docTotal - 1n) / docTotal);
    return { line, gross, tax: line.tax * dir, share: floor, remainder: scaled - floor * docTotal };
  });
  // The shares' floors fall short of the payment by fewer cents than there are lines.
  let left = allocated - rows.reduce((sum, row) => sum + row.share, 0n);
  const byRemainder = [...rows.keys()].sort((a, b) => {
    const ra = rows[a]?.remainder ?? 0n;
    const rb = rows[b]?.remainder ?? 0n;
    return rb > ra ? 1 : rb < ra ? -1 : a - b;
  });
  for (const index of byRemainder) {
    const row = rows[index];
    if (left <= 0n || !row) break;
    row.share += 1n;
    left -= 1n;
  }

  return rows
    .filter((row) => row.share !== 0n && row.gross !== 0n)
    .map((row) => {
      const taxShare = divideRounded(row.tax * row.share, row.gross);
      const factor = dir * settlement.sign;
      return {
        entryId: settlement.entryId,
        entryNumber: settlement.entryNumber,
        date: settlement.date,
        description: settlement.description,
        late: settlement.late,
        accountId: row.line.accountId,
        accountCode: row.line.accountCode,
        accountName: row.line.accountName,
        accountType: row.line.accountType,
        taxCodeId: row.line.taxCodeId,
        taxCode: row.line.taxCode,
        taxKind: row.line.taxKind,
        taxAppliesTo: row.line.taxAppliesTo,
        taxRate: row.line.taxRate,
        accountUsualKind: row.line.accountUsualKind ?? null,
        accountUsualRate: row.line.accountUsualRate ?? null,
        net: (row.share - taxShare) * factor,
        tax: taxShare * factor,
      };
    });
}

// ---------------------------------------------------------------------------------------------
// The statement

/** What the person types on the statement. Money is whole dollars unless it says cents. */
export type BasManualInputs = {
  /** G7: adjustments increasing GST on sales, including GST, in cents (may be negative). */
  g7: bigint;
  /** G13: purchases for making input taxed sales, including GST, in cents. */
  g13: bigint;
  /** G15: private use or non-deductible purchases, including GST, in cents. */
  g15: bigint;
  /** G18: adjustments increasing GST on purchases, including GST, in cents (may be negative). */
  g18: bigint;
  /** Wages and tax withheld paid outside Meroidea's payroll, in cents. */
  w1Other: bigint;
  w2Other: bigint;
  /** W3: other amounts withheld; W4: withheld where no ABN was quoted. Cents. */
  w3: bigint;
  w4: bigint;
  /** PAYG instalments: option 1 (amount) or 2 (income × rate). */
  instalmentOption: 'none' | 'amount' | 'rate';
  /**
   * Option 1: T7 is the instalment on the ATO's notice. Varying it (form NAT 4189): T8 is the
   * estimated tax for the year and T9 the varied amount payable for the quarter, which goes to
   * 5A. Cents.
   */
  t7: bigint;
  t8: bigint | null;
  t9: bigint | null;
  /** T1: instalment income, in cents; T2: the ATO's rate, T3: a varied rate, as percent text. */
  t1: bigint;
  t2: string | null;
  t3: string | null;
  /** T4: the reason code for varying either option (21–27 on the form). */
  t4: string | null;
  /** 5B: credit from a PAYG instalment variation. Cents. */
  b5: bigint;
  /** WET, LCT, FBT instalments, deferred instalment, fuel tax credits. Cents. */
  c1: bigint;
  d1: bigint;
  e1: bigint;
  f1: bigint;
  a6: bigint;
  b6: bigint;
  a7: bigint;
  c7: bigint;
  d7: bigint;
};

export const EMPTY_MANUAL: BasManualInputs = {
  g7: 0n,
  g13: 0n,
  g15: 0n,
  g18: 0n,
  w1Other: 0n,
  w2Other: 0n,
  w3: 0n,
  w4: 0n,
  instalmentOption: 'none',
  t7: 0n,
  t8: null,
  t9: null,
  t1: 0n,
  t2: null,
  t3: null,
  t4: null,
  b5: 0n,
  c1: 0n,
  d1: 0n,
  e1: 0n,
  f1: 0n,
  a6: 0n,
  b6: 0n,
  a7: 0n,
  c7: 0n,
  d7: 0n,
};

/** Payroll as the ledger holds it: gross wages and PAYG withheld from released payslips. */
export type PayrollTotals = { gross: bigint; withheld: bigint };

/** Whole-dollar labels as they go on the form. */
export type BasLabels = {
  G1: bigint;
  G2: bigint;
  G3: bigint;
  G4: bigint;
  G5: bigint;
  G6: bigint;
  G7: bigint;
  G8: bigint;
  G9: bigint;
  G10: bigint;
  G11: bigint;
  G12: bigint;
  G13: bigint;
  G14: bigint;
  G15: bigint;
  G16: bigint;
  G17: bigint;
  G18: bigint;
  G19: bigint;
  G20: bigint;
  '1A': bigint;
  '1B': bigint;
  '1C': bigint;
  '1D': bigint;
  '1E': bigint;
  '1F': bigint;
  /** 1A + 1C + 1E, 1B + 1D + 1F, and their difference (3, shown without a sign). */
  '2A': bigint;
  '2B': bigint;
  '3': bigint;
  W1: bigint;
  W2: bigint;
  W3: bigint;
  W4: bigint;
  W5: bigint;
  T1: bigint;
  T7: bigint;
  T8: bigint;
  T9: bigint;
  T11: bigint;
  '4': bigint;
  '5A': bigint;
  '5B': bigint;
  '6A': bigint;
  '6B': bigint;
  '7': bigint;
  '7C': bigint;
  '7D': bigint;
  '8A': bigint;
  '8B': bigint;
  '9': bigint;
};

export type BasLabel = keyof BasLabels;

export type BasCheckCode =
  | 'uncoded'
  | 'wrong_side'
  | 'tax_mismatch'
  | 'tax_on_zero_rate'
  | 'gst_unusual_for_account'
  | 'no_gst_unusual_for_account'
  | 'gst_account_differs'
  | 'negative_label'
  | 'payroll_hidden'
  | 'late_entries'
  | 'tax_invoice_needed';

export type BasCheck = {
  code: BasCheckCode;
  /** error: do not lodge until fixed; warning: look before lodging; info: worth knowing. */
  severity: 'error' | 'warning' | 'info';
  message: string;
  entryIds: string[];
};

export type BasResult = {
  /** Exact amounts, in cents, before the cents are dropped. */
  exact: {
    gstOnSales: bigint;
    gstOnPurchases: bigint;
    salesGross: bigint;
    purchasesGross: bigint;
    salesNet: bigint;
    /** W2 + W3 + W4 before the cents are dropped: what the PAYG settlement moves. */
    paygWithheld: bigint;
  };
  labels: BasLabels;
  /** 9 is what the business pays (positive) or is refunded (negative), in whole dollars. */
  netPayable: bigint;
  items: ClassifiedItem[];
  checks: BasCheck[];
};

export type BasRegistrations = {
  gst: boolean;
  paygWithholding: boolean;
  fuelTaxCredits: boolean;
  wineEqualisationTax: boolean;
  luxuryCarTax: boolean;
  fbtInstalments: boolean;
};

/** A percentage such as "4.5" → hundredths of a percent, or null if it is not one. */
function ratePoints(rate: string | null): bigint | null {
  const text = (rate ?? '').trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) return null;
  const [whole = '0', fraction = ''] = text.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

/** Only purchases above this, including GST, need a tax invoice to claim the GST credit. */
const TAX_INVOICE_THRESHOLD = 8250n;
const MAX_CHECK_ENTRIES = 50;

function uniqueIds(items: { entryId: string }[]): string[] {
  return [...new Set(items.map((item) => item.entryId))].slice(0, MAX_CHECK_ENTRIES);
}

/**
 * Every label of one statement, from its taxed lines, the payroll it covers and what was typed.
 * `gstAccountMovement` is the change in the GST account over the same lines (accrual only); when
 * it differs from 1A − 1B, something reached the GST account without a tax code.
 */
export function computeBas(input: {
  items: BasItem[];
  payroll: PayrollTotals | null;
  manual: BasManualInputs;
  registrations: BasRegistrations;
  basis: GstBasis;
  gstAccountMovement: bigint | null;
}): BasResult {
  const { manual, registrations } = input;
  const items = input.items.map(classifyItem);
  const checks: BasCheck[] = [];
  const sum = (label: GLabel) =>
    items
      .filter((item) => item.labels.includes(label))
      .reduce((total, item) => total + item.gross, 0n);

  const sales = items.filter((item) => item.side === 'sales');
  const purchases = items.filter((item) => item.side === 'purchases');
  const salesGross = sales.reduce((total, item) => total + item.gross, 0n);
  const purchasesGross = purchases.reduce((total, item) => total + item.gross, 0n);
  const salesNet = sales.reduce((total, item) => total + (item.gross - item.gst), 0n);
  const recordedSalesGst = sales.reduce((total, item) => total + item.gst, 0n);
  const recordedPurchaseGst = purchases.reduce((total, item) => total + item.gst, 0n);

  // Adjustments typed as GST-inclusive amounts carry one eleventh as GST.
  let gstOnSales = recordedSalesGst + divideRounded(manual.g7, 11n);
  let gstOnPurchases =
    recordedPurchaseGst + divideRounded(manual.g18, 11n) - divideRounded(manual.g15, 11n);
  // A label is never negative: GST owed back on sales is a credit, and the reverse.
  if (gstOnSales < 0n) {
    gstOnPurchases -= gstOnSales;
    gstOnSales = 0n;
  }
  if (gstOnPurchases < 0n) {
    gstOnSales -= gstOnPurchases;
    gstOnPurchases = 0n;
  }

  const negative: string[] = [];
  const dollars = (name: string, cents: bigint) => {
    if (cents < 0n) {
      negative.push(name);
      return 0n;
    }
    return wholeDollars(cents);
  };

  const g1 = dollars('G1', sum('G1'));
  const g2 = dollars('G2', sum('G2'));
  const g3 = dollars('G3', sum('G3'));
  const g4 = dollars('G4', sum('G4'));
  const g5 = g2 + g3 + g4;
  const g6 = g1 - g5;
  const g7 = wholeDollars(manual.g7);
  const g8 = g6 + g7;
  const g9 = g8 > 0n ? g8 / 11n : 0n;
  const g10 = dollars('G10', sum('G10'));
  const g11 = dollars('G11', sum('G11'));
  const g12 = g10 + g11;
  const g13 = wholeDollars(manual.g13);
  const g14 = dollars('G14', sum('G14'));
  const g15 = wholeDollars(manual.g15);
  const g16 = g13 + g14 + g15;
  const g17 = g12 - g16;
  const g18 = wholeDollars(manual.g18);
  const g19 = g17 + g18;
  const g20 = g19 > 0n ? g19 / 11n : 0n;

  const gstOn = registrations.gst;
  const a1 = gstOn ? wholeDollars(gstOnSales) : 0n;
  const b1 = gstOn ? wholeDollars(gstOnPurchases) : 0n;

  const payroll = input.payroll ?? { gross: 0n, withheld: 0n };
  const w = registrations.paygWithholding;
  const w1 = w ? dollars('W1', payroll.gross + manual.w1Other) : 0n;
  const w2 = w ? dollars('W2', payroll.withheld + manual.w2Other) : 0n;
  const w3 = w ? wholeDollars(manual.w3) : 0n;
  const w4 = w ? wholeDollars(manual.w4) : 0n;
  const w5 = w2 + w4 + w3;
  const paygWithheld = w ? payroll.withheld + manual.w2Other + manual.w3 + manual.w4 : 0n;

  let t11 = 0n;
  let a5 = 0n;
  const t1 = wholeDollars(manual.t1);
  const t7 = wholeDollars(manual.t7);
  const t8 = manual.t8 === null ? null : wholeDollars(manual.t8);
  const t9 = manual.t9 === null ? null : wholeDollars(manual.t9);
  if (manual.instalmentOption === 'amount') {
    // A varied amount (T9) replaces the notice's amount (T7) at 5A.
    a5 = t9 ?? t7;
  } else if (manual.instalmentOption === 'rate') {
    const points = ratePoints(manual.t3) ?? ratePoints(manual.t2) ?? 0n;
    t11 = (t1 * points) / 10000n;
    a5 = t11;
  }
  const b5 = wholeDollars(manual.b5);

  const c1 = registrations.wineEqualisationTax ? wholeDollars(manual.c1) : 0n;
  const d1 = registrations.wineEqualisationTax ? wholeDollars(manual.d1) : 0n;
  const e1 = registrations.luxuryCarTax ? wholeDollars(manual.e1) : 0n;
  const f1 = registrations.luxuryCarTax ? wholeDollars(manual.f1) : 0n;
  const a6 = registrations.fbtInstalments ? wholeDollars(manual.a6) : 0n;
  const b6 = registrations.fbtInstalments ? wholeDollars(manual.b6) : 0n;
  const a7 = wholeDollars(manual.a7);
  const c7 = registrations.fuelTaxCredits ? wholeDollars(manual.c7) : 0n;
  const d7 = registrations.fuelTaxCredits ? wholeDollars(manual.d7) : 0n;

  // As the forms with wine and luxury car tax lay it out: 8A = 2A + 4 + 5A + 6A + 7 + 7C.
  const a2 = a1 + c1 + e1;
  const b2 = b1 + d1 + f1;
  const a8 = a2 + w5 + a5 + a6 + a7 + c7;
  const b8 = b2 + b5 + b6 + d7;
  const net = a8 - b8;

  // Checks: what a careful bookkeeper would look at before lodging.
  const uncoded = items.filter((item) => item.labels.includes('uncoded') && item.net !== 0n);
  if (uncoded.length > 0) {
    checks.push({
      code: 'uncoded',
      severity: 'warning',
      message: `${uncoded.length} income or expense line${uncoded.length === 1 ? ' has' : 's have'} no tax code, so ${uncoded.length === 1 ? 'it is' : 'they are'} left off the statement.`,
      entryIds: uniqueIds(uncoded),
    });
  }
  const wrongSide = items.filter(
    (item) =>
      item.side !== 'none' &&
      item.taxAppliesTo !== 'both' &&
      ((item.side === 'sales' && item.accountType === 'expense') ||
        (item.side === 'purchases' && item.accountType === 'income')),
  );
  if (wrongSide.length > 0) {
    checks.push({
      code: 'wrong_side',
      severity: 'warning',
      message: `${wrongSide.length} line${wrongSide.length === 1 ? ' uses' : 's use'} a sales tax code on an expense account, or a purchases code on an income account.`,
      entryIds: uniqueIds(wrongSide),
    });
  }
  const zeroTaxed = items.filter(
    (item) => item.side !== 'none' && item.gst !== 0n && (ratePoints(item.taxRate) ?? 0n) === 0n,
  );
  if (zeroTaxed.length > 0) {
    checks.push({
      code: 'tax_on_zero_rate',
      severity: 'warning',
      message: `${zeroTaxed.length} line${zeroTaxed.length === 1 ? ' carries' : 's carry'} GST under a tax-free code.`,
      entryIds: uniqueIds(zeroTaxed),
    });
  }
  const mismatched = items.filter((item) => {
    const points = ratePoints(item.taxRate);
    if (item.side === 'none' || !points) return false;
    const net = item.gross - item.gst;
    // GST worked out on the amount before tax, or inside the amount after it, can differ by a
    // cent on either side of the line's own rounding.
    const expected = divideRounded(net * points, 10000n);
    const difference = expected - item.gst;
    return difference > 1n || difference < -1n;
  });
  if (mismatched.length > 0) {
    checks.push({
      code: 'tax_mismatch',
      severity: 'warning',
      message: `${mismatched.length} line${mismatched.length === 1 ? '’s' : 's’'} GST is not the tax code’s rate of the amount.`,
      entryIds: uniqueIds(mismatched),
    });
  }
  // A line coded unlike its account's usual code. GST where the account usually has none risks
  // over-claiming; no GST where it usually has some is often right (GST-free basic food).
  const usuallyTaxed = (item: ClassifiedItem) =>
    item.accountUsualKind !== undefined &&
    item.accountUsualKind !== null &&
    item.accountUsualKind !== 'out_of_scope' &&
    (ratePoints(item.accountUsualRate ?? null) ?? 0n) > 0n;
  const usuallyUntaxed = (item: ClassifiedItem) =>
    item.accountUsualKind !== undefined &&
    item.accountUsualKind !== null &&
    (item.accountUsualKind === 'out_of_scope' ||
      (ratePoints(item.accountUsualRate ?? null) ?? 0n) === 0n);
  const unusualGst = items.filter(
    (item) => item.side !== 'none' && item.gst !== 0n && usuallyUntaxed(item),
  );
  if (unusualGst.length > 0) {
    checks.push({
      code: 'gst_unusual_for_account',
      severity: 'warning',
      message: `${unusualGst.length} line${unusualGst.length === 1 ? ' has' : 's have'} GST on an account that usually carries none (such as bank fees or wages). Check the GST was really charged.`,
      entryIds: uniqueIds(unusualGst),
    });
  }
  const unusualFree = items.filter(
    (item) =>
      item.side !== 'none' &&
      item.gst === 0n &&
      item.gross !== 0n &&
      (ratePoints(item.taxRate) ?? 0n) === 0n &&
      item.taxKind !== 'export' &&
      usuallyTaxed(item),
  );
  if (unusualFree.length > 0) {
    checks.push({
      code: 'no_gst_unusual_for_account',
      severity: 'info',
      message: `${unusualFree.length} line${unusualFree.length === 1 ? ' is' : 's are'} coded without GST on an account that usually has it. Right for GST-free items; otherwise GST may be missing.`,
      entryIds: uniqueIds(unusualFree),
    });
  }
  if (input.basis === 'accrual' && input.gstAccountMovement !== null) {
    const recordedNet = recordedSalesGst - recordedPurchaseGst;
    if (input.gstAccountMovement !== recordedNet) {
      checks.push({
        code: 'gst_account_differs',
        severity: 'warning',
        message: `The GST account moved ${formatCents(input.gstAccountMovement)} in this period, but the GST on taxed lines nets to ${formatCents(recordedNet)}. A journal may have reached the GST account without a tax code.`,
        entryIds: [],
      });
    }
  }
  if (negative.length > 0) {
    checks.push({
      code: 'negative_label',
      severity: 'warning',
      message: `${negative.join(', ')} came out below zero and ${negative.length === 1 ? 'is' : 'are'} shown as 0. Credits larger than the period's own sales or purchases need an accountant's look.`,
      entryIds: [],
    });
  }
  if (registrations.paygWithholding && input.payroll === null) {
    checks.push({
      code: 'payroll_hidden',
      severity: 'error',
      message:
        'Wages and tax withheld are hidden from you, so W1 and W2 cannot be worked out. Someone who may see pay in the books must prepare this statement.',
      entryIds: [],
    });
  }
  const late = items.filter((item) => item.late && item.side !== 'none');
  if (late.length > 0) {
    checks.push({
      code: 'late_entries',
      severity: 'info',
      message: `${late.length} line${late.length === 1 ? '' : 's'} dated in an earlier, lodged period ${late.length === 1 ? 'was' : 'were'} entered after it was lodged, and ${late.length === 1 ? 'is' : 'are'} included here.`,
      entryIds: uniqueIds(late),
    });
  }
  const needInvoice = purchases.filter(
    (item) => item.gst > 0n && item.gross > TAX_INVOICE_THRESHOLD,
  );
  if (needInvoice.length > 0) {
    checks.push({
      code: 'tax_invoice_needed',
      severity: 'info',
      message: `${needInvoice.length} purchase${needInvoice.length === 1 ? '' : 's'} over $82.50 claim${needInvoice.length === 1 ? 's' : ''} GST. Keep a tax invoice for each before claiming.`,
      entryIds: uniqueIds(needInvoice),
    });
  }

  return {
    exact: { gstOnSales, gstOnPurchases, salesGross, purchasesGross, salesNet, paygWithheld },
    labels: {
      G1: g1,
      G2: g2,
      G3: g3,
      G4: g4,
      G5: g5,
      G6: g6,
      G7: g7,
      G8: g8,
      G9: g9,
      G10: g10,
      G11: g11,
      G12: g12,
      G13: g13,
      G14: g14,
      G15: g15,
      G16: g16,
      G17: g17,
      G18: g18,
      G19: g19,
      G20: g20,
      '1A': a1,
      '1B': b1,
      '1C': c1,
      '1D': d1,
      '1E': e1,
      '1F': f1,
      '2A': a2,
      '2B': b2,
      '3': a2 >= b2 ? a2 - b2 : b2 - a2,
      W1: w1,
      W2: w2,
      W3: w3,
      W4: w4,
      W5: w5,
      T1: t1,
      T7: t7,
      T8: t8 ?? 0n,
      T9: t9 ?? 0n,
      T11: t11,
      '4': w5,
      '5A': a5,
      '5B': b5,
      '6A': a6,
      '6B': b6,
      '7': a7,
      '7C': c7,
      '7D': d7,
      '8A': a8,
      '8B': b8,
      '9': net < 0n ? -net : net,
    },
    netPayable: net,
    items,
    checks,
  };
}

/** The labels a form of this kind shows in its GST section. */
/** The reason codes for varying a GST or PAYG instalment (G24, T4), as printed on the form. */
export const VARIATION_REASONS: { code: string; label: string; paygOnly: boolean }[] = [
  { code: '21', label: 'Change in investments', paygOnly: true },
  { code: '22', label: 'Current business structure not continuing', paygOnly: false },
  { code: '23', label: 'Significant change in trading conditions', paygOnly: false },
  { code: '24', label: 'Internal business restructure', paygOnly: false },
  { code: '25', label: 'Change in legislation or product mix', paygOnly: false },
  { code: '26', label: 'Financial market changes', paygOnly: false },
  { code: '27', label: 'Use of income tax losses', paygOnly: true },
];

export function gstLabelsFor(method: ReportingMethod): BasLabel[] {
  return method === 'full' ? ['G1', 'G2', 'G3', 'G10', 'G11'] : ['G1'];
}

/** What a label means, in the ATO's words, shortened. */
export const LABEL_NAMES: Record<BasLabel, string> = {
  G1: 'Total sales (including any GST)',
  G2: 'Export sales',
  G3: 'Other GST-free sales',
  G4: 'Input taxed sales',
  G5: 'G2 + G3 + G4',
  G6: 'Total sales subject to GST (G1 − G5)',
  G7: 'Adjustments',
  G8: 'Total sales subject to GST after adjustments (G6 + G7)',
  G9: 'GST on sales (G8 ÷ 11)',
  G10: 'Capital purchases (including any GST)',
  G11: 'Non-capital purchases (including any GST)',
  G12: 'G10 + G11',
  G13: 'Purchases for making input taxed sales',
  G14: 'Purchases without GST in the price',
  G15: 'Estimated purchases for private use or not income tax deductible',
  G16: 'G13 + G14 + G15',
  G17: 'Total purchases subject to GST (G12 − G16)',
  G18: 'Adjustments',
  G19: 'Total purchases subject to GST after adjustments (G17 + G18)',
  G20: 'GST on purchases (G19 ÷ 11)',
  '1A': 'GST on sales',
  '1B': 'GST on purchases',
  '1C': 'Wine equalisation tax',
  '1D': 'Wine equalisation tax refundable',
  '1E': 'Luxury car tax',
  '1F': 'Luxury car tax refundable',
  '2A': '1A + 1C + 1E',
  '2B': '1B + 1D + 1F',
  '3': 'GST net amount (2A − 2B)',
  W1: 'Total salary, wages and other payments',
  W2: 'Amount withheld from payments shown at W1',
  W3: 'Other amounts withheld',
  W4: 'Amount withheld where no ABN is quoted',
  W5: 'Total amounts withheld (W2 + W4 + W3)',
  T1: 'PAYG instalment income',
  T7: 'Instalment amount',
  T8: 'Estimated tax for the year',
  T9: 'Varied amount payable for the quarter',
  T11: 'T1 × T2 (or T3)',
  '4': 'PAYG tax withheld',
  '5A': 'PAYG income tax instalment',
  '5B': 'Credit from PAYG income tax instalment variation',
  '6A': 'FBT instalment',
  '6B': 'Credit from FBT instalment variation',
  '7': 'Deferred company/fund instalment',
  '7C': 'Fuel tax credit over claim',
  '7D': 'Fuel tax credit',
  '8A': 'Amounts you owe the ATO',
  '8B': 'Amounts the ATO owes you',
  '9': 'Payment or refund',
};

/** Labels as strings for storing and sending to the browser (bigint does not serialise). */
export function labelsToStrings(labels: BasLabels): Record<BasLabel, string> {
  return Object.fromEntries(
    Object.entries(labels).map(([key, value]) => [key, value.toString()]),
  ) as Record<BasLabel, string>;
}
