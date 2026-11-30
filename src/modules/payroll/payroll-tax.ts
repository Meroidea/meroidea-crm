/**
 * State and territory payroll tax (ADR-102). Pure: tested on its own
 * (tests/unit/payroll-tax.test.ts). Amounts are integer cents.
 *
 * Rates change every year and each revenue office words its rules differently, so the rules
 * live here as data, one entry per state per financial year, with where each figure came from.
 * A state whose figures could not be confirmed from its revenue office is marked so: the
 * business then enters the rate and threshold from its own notice, and nothing is guessed.
 *
 * Everywhere, the threshold (deduction) a business claims in one state is that state's share of
 * its Australian wages: threshold × state wages ÷ Australian wages. Grouped businesses share one
 * threshold between them; a business in a group enters its share instead.
 */

export const PAYROLL_TAX_STATES = ['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'] as const;
export type PayrollTaxState = (typeof PAYROLL_TAX_STATES)[number];

export const STATE_NAMES: Record<PayrollTaxState, string> = {
  NSW: 'New South Wales',
  VIC: 'Victoria',
  QLD: 'Queensland',
  WA: 'Western Australia',
  SA: 'South Australia',
  TAS: 'Tasmania',
  ACT: 'Australian Capital Territory',
  NT: 'Northern Territory',
};

/**
 * How the full annual deduction shrinks as Australian wages grow, before it is shared by state.
 * - none: the threshold, whatever the wages.
 * - linear: reduced by `perDollar` of every dollar of Australian wages above `from`, never below 0.
 * - sa_bands: South Australia's nil band, variable band and full rate (see `annualTax`).
 */
export type DeductionRule =
  | { kind: 'none' }
  | { kind: 'linear'; from: number; perDollarNumerator: number; perDollarDenominator: number }
  | { kind: 'sa_bands'; nilTo: number; variableTo: number };

/** Rate in hundredths of a percent (5.45% is 545), by Australian wages. */
export type RateBand = { aboveCents: number; basisPoints: number };

export type StateRules = {
  state: PayrollTaxState;
  /** First day of the financial year these apply to, e.g. "2026-07-01". */
  yearStart: string;
  confirmed: true;
  thresholdCents: number;
  deduction: DeductionRule;
  /** Highest `aboveCents` the Australian wages pass sets the rate. */
  rates: RateBand[];
  /** Monthly returns: the month's deduction from the annual one. */
  monthly: 'days' | 'twelfths';
  /** Australian wages above which a levy or surcharge applies that Meroidea does not work out. */
  surchargeFromCents: number | null;
  /** A concessional rate some employers can apply for (regional employers). */
  concession: { label: string; basisPoints: number } | null;
  sources: string[];
  notes: string[];
};

export type UnconfirmedState = {
  state: PayrollTaxState;
  yearStart: string;
  confirmed: false;
  sources: string[];
  notes: string[];
};

const M = 100_000_000; // one million dollars, in cents

/**
 * 2026–27. NSW and SA are from their revenue offices' own pages; Victoria and Queensland from
 * their offices' pages with the taper confirmed by several payroll publishers; Western Australia
 * from several payroll publishers that cite RevenueWA. Tasmania, the ACT and the NT could not be
 * confirmed (their sites refused automated reading) and wait for the business's own figures.
 */
export const PAYROLL_TAX_RULES: (StateRules | UnconfirmedState)[] = [
  {
    state: 'NSW',
    yearStart: '2026-07-01',
    confirmed: true,
    thresholdCents: 1.2 * M,
    deduction: { kind: 'none' },
    rates: [{ aboveCents: 0, basisPoints: 545 }],
    monthly: 'days',
    surchargeFromCents: null,
    concession: null,
    sources: [
      'https://www.revenue.nsw.gov.au/taxes-duties-levies-royalties/payroll-tax/lodge-and-pay-returns/thresholds-and-rates',
    ],
    notes: [
      'Monthly threshold: $1.2 million × days in the month ÷ days in the year (2026–27: $92,055 for 28 days, $98,630 for 30, $101,918 for 31).',
      'Monthly returns are due 7 days after the month ends; June is on the annual return.',
    ],
  },
  {
    state: 'VIC',
    yearStart: '2026-07-01',
    confirmed: true,
    thresholdCents: 1 * M,
    deduction: { kind: 'linear', from: 3 * M, perDollarNumerator: 1, perDollarDenominator: 2 },
    rates: [{ aboveCents: 0, basisPoints: 485 }],
    monthly: 'twelfths',
    surchargeFromCents: 10 * M,
    concession: { label: 'Regional Victorian employer', basisPoints: 121.25 },
    sources: [
      'https://www.sro.vic.gov.au/about-us/rates-and-statistics/current-rates/payroll-tax-current-rates',
    ],
    notes: [
      'Deduction $1,000,000 a year ($83,333 a month), reduced by 50 cents for each dollar of Australian wages above $3 million; nil at $5 million.',
      'The mental health and wellbeing surcharge and the COVID-19 debt surcharge apply above $10 million of Australian wages and are not worked out here.',
    ],
  },
  {
    state: 'QLD',
    yearStart: '2026-07-01',
    confirmed: true,
    thresholdCents: 1.3 * M,
    deduction: { kind: 'linear', from: 1.3 * M, perDollarNumerator: 1, perDollarDenominator: 7 },
    rates: [
      { aboveCents: 0, basisPoints: 475 },
      { aboveCents: 6.5 * M, basisPoints: 495 },
    ],
    monthly: 'twelfths',
    surchargeFromCents: 10 * M,
    concession: { label: 'Regional employer (1% discount until 30 June 2030)', basisPoints: 375 },
    sources: ['https://qro.qld.gov.au/payroll-tax/liability/rates-thresholds/'],
    notes: [
      '4.75% up to $6.5 million of Australian wages, 4.95% above. Threshold $1.3 million, reduced by $1 for every $7 above it; nil at $10.4 million.',
      'The mental health levy applies above $10 million of Australian wages and is not worked out here.',
    ],
  },
  {
    state: 'WA',
    yearStart: '2026-07-01',
    confirmed: true,
    thresholdCents: 1 * M,
    deduction: { kind: 'linear', from: 1 * M, perDollarNumerator: 2, perDollarDenominator: 13 },
    rates: [{ aboveCents: 0, basisPoints: 550 }],
    monthly: 'twelfths',
    surchargeFromCents: null,
    concession: null,
    sources: ['https://www.wa.gov.au/service/financial-management/taxation-and-duty'],
    notes: [
      '5.5%. Threshold $1 million, reduced by $2 for every $13 of Australian wages above it; nil at $7.5 million.',
    ],
  },
  {
    state: 'SA',
    yearStart: '2026-07-01',
    confirmed: true,
    thresholdCents: 0.6 * M,
    deduction: { kind: 'sa_bands', nilTo: 1.5 * M, variableTo: 1.7 * M },
    rates: [{ aboveCents: 0, basisPoints: 495 }],
    monthly: 'twelfths',
    surchargeFromCents: null,
    concession: null,
    sources: [
      'https://www.revenuesa.sa.gov.au/payrolltax/rates-and-thresholds',
      'https://www.revenuesa.sa.gov.au/payrolltax/how-is-payroll-tax-calculated',
    ],
    notes: [
      'Nil up to $1.5 million of Australian wages; a variable rate from 0% to 4.95% between $1.5 million and $1.7 million (use RevenueSA’s calculator); 4.95% above, after a deduction of up to $600,000 a year ($50,000 a month).',
      'Monthly returns are due by the 7th of the next month; the annual reconciliation by 28 July after the year.',
    ],
  },
  {
    state: 'TAS',
    yearStart: '2026-07-01',
    confirmed: false,
    sources: ['https://www.sro.tas.gov.au/payroll-tax'],
    notes: ['Enter the rate and threshold from the State Revenue Office of Tasmania.'],
  },
  {
    state: 'ACT',
    yearStart: '2026-07-01',
    confirmed: false,
    sources: ['https://www.revenue.act.gov.au/payroll-tax'],
    notes: ['Enter the rate and threshold from the ACT Revenue Office.'],
  },
  {
    state: 'NT',
    yearStart: '2026-07-01',
    confirmed: false,
    sources: ['https://treasury.nt.gov.au/dtf/territory-revenue-office/payroll-tax'],
    notes: ['Enter the rate and threshold from the Territory Revenue Office.'],
  },
];

/**
 * 2025–26: the same figures applied in NSW, Victoria, Queensland, Western Australia and South
 * Australia (each office's page shows them in force from before 1 July 2025: NSW lists both
 * years; Victoria's apply "from 1 July 2025 onward"; RevenueSA's deduction is the same for both
 * reconciliations).
 */
for (const rule of [...PAYROLL_TAX_RULES]) {
  if (rule.yearStart === '2026-07-01' && rule.confirmed) {
    PAYROLL_TAX_RULES.push({ ...rule, yearStart: '2025-07-01' });
  }
}

/** Figures the business enters for a state Meroidea has no confirmed rules for. */
export type EnteredRules = { thresholdCents: number; basisPoints: number };

export function rulesFor(
  state: PayrollTaxState,
  yearStart: string,
): StateRules | UnconfirmedState | null {
  return (
    PAYROLL_TAX_RULES.find((rule) => rule.state === state && rule.yearStart === yearStart) ?? null
  );
}

/** Rounds a non-negative fraction of cents half up. */
function divide(numerator: bigint, denominator: bigint): number {
  return Number((numerator * 2n + denominator) / (denominator * 2n));
}

/** The full-year deduction before it is shared by state, given the Australian wages. */
export function fullDeductionCents(rules: StateRules, australianCents: number): number {
  const rule = rules.deduction;
  if (rule.kind === 'none' || rule.kind === 'sa_bands') return rules.thresholdCents;
  if (australianCents <= rule.from) return rules.thresholdCents;
  const reduction = divide(
    BigInt(australianCents - rule.from) * BigInt(rule.perDollarNumerator),
    BigInt(rule.perDollarDenominator),
  );
  return Math.max(rules.thresholdCents - reduction, 0);
}

export function rateFor(rules: StateRules, australianCents: number): number {
  let basisPoints = rules.rates[0]?.basisPoints ?? 0;
  for (const band of rules.rates) {
    if (australianCents > band.aboveCents) basisPoints = band.basisPoints;
  }
  return basisPoints;
}

export type PayrollTaxResult =
  | {
      status: 'computed';
      taxableCents: number;
      deductionCents: number;
      basisPoints: number;
      taxCents: number;
      warnings: string[];
    }
  | { status: 'not_computed'; reason: string };

/** Tax on wages above the deduction, at a rate in basis points (hundredths of a percent). */
function taxOn(stateCents: number, deductionCents: number, basisPoints: number): number {
  const taxable = Math.max(stateCents - deductionCents, 0);
  // basisPoints may carry a fraction (1.2125% is 121.25): work in ten-thousandths of a point.
  const scaled = BigInt(Math.round(basisPoints * 100));
  return divide(BigInt(taxable) * scaled, 1_000_000n);
}

/**
 * Payroll tax for a period in one state. `share` is the part of the year the period is: the whole
 * year for the annual return, or one month. The deduction is the state's share of the Australian
 * wages, then the period's part of the year (days, or twelfths where the office uses a flat
 * monthly figure). `australianAnnualCents` decides the taper and the rate: the year's actual
 * wages for the annual return, or the business's estimate for the year on a monthly return.
 */
export function payrollTax(input: {
  rules: StateRules | UnconfirmedState;
  entered?: EnteredRules | null;
  stateCents: number;
  australianCents: number;
  australianAnnualCents: number;
  period: { kind: 'year' } | { kind: 'month'; days: number; daysInYear: number };
  concession?: boolean;
  /** For a member of a group: its share of the group's deduction, replacing the usual share. */
  groupDeductionCents?: number | null;
}): PayrollTaxResult {
  const { rules, stateCents, australianCents, australianAnnualCents, period } = input;
  if (stateCents < 0 || australianCents < stateCents) {
    return { status: 'not_computed', reason: 'State wages cannot exceed Australian wages.' };
  }
  const share = (annual: number, monthly: StateRules['monthly'] | 'days') => {
    const ofWages =
      australianCents === 0
        ? 0
        : divide(BigInt(annual) * BigInt(stateCents), BigInt(australianCents));
    if (period.kind === 'year') return ofWages;
    return monthly === 'twelfths'
      ? divide(BigInt(ofWages), 12n)
      : divide(BigInt(ofWages) * BigInt(period.days), BigInt(period.daysInYear));
  };

  if (!rules.confirmed) {
    if (!input.entered) {
      return {
        status: 'not_computed',
        reason: `Enter the ${STATE_NAMES[rules.state]} rate and threshold from the revenue office.`,
      };
    }
    const deduction = input.groupDeductionCents ?? share(input.entered.thresholdCents, 'days');
    return {
      status: 'computed',
      taxableCents: stateCents,
      deductionCents: Math.min(deduction, stateCents),
      basisPoints: input.entered.basisPoints,
      taxCents: taxOn(stateCents, deduction, input.entered.basisPoints),
      warnings: ['Worked out from the rate and threshold you entered.'],
    };
  }

  const warnings: string[] = [];
  if (rules.deduction.kind === 'sa_bands') {
    if (australianAnnualCents <= rules.deduction.nilTo) {
      return {
        status: 'computed',
        taxableCents: stateCents,
        deductionCents: stateCents,
        basisPoints: 0,
        taxCents: 0,
        warnings,
      };
    }
    if (australianAnnualCents <= rules.deduction.variableTo) {
      return {
        status: 'not_computed',
        reason:
          'Australian wages between $1.5 million and $1.7 million take South Australia’s variable rate: use RevenueSA’s payroll tax calculator.',
      };
    }
  }
  if (rules.surchargeFromCents !== null && australianAnnualCents > rules.surchargeFromCents) {
    warnings.push(
      `Australian wages are above $${(rules.surchargeFromCents / 100).toLocaleString('en-AU')}: a levy or surcharge applies in ${STATE_NAMES[rules.state]} that is not included here.`,
    );
  }
  const full = fullDeductionCents(rules, australianAnnualCents);
  const deduction = input.groupDeductionCents ?? share(full, rules.monthly);
  const basisPoints =
    input.concession && rules.concession
      ? rules.concession.basisPoints
      : rateFor(rules, australianAnnualCents);
  return {
    status: 'computed',
    taxableCents: stateCents,
    deductionCents: Math.min(deduction, stateCents),
    basisPoints,
    taxCents: taxOn(stateCents, deduction, basisPoints),
    warnings,
  };
}

/** Days in the financial year starting on this day: 366 when it holds 29 February. */
export function daysInFinancialYear(yearStart: string): number {
  const year = Number(yearStart.slice(0, 4)) + 1;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return leap ? 366 : 365;
}

/** Exact cents from a numeric(14,2) string. */
export function toCents(amount: string): number {
  const negative = amount.trim().startsWith('-');
  const [whole = '0', fraction = ''] = amount.trim().replace('-', '').split('.');
  const value = Number(whole) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2));
  return negative ? -value : value;
}

/** What one payslip adds to payroll tax wages, in cents. */
export type PayslipWages = {
  /** Gross before salary sacrifice, plus the employer's super, less exempt parental leave. */
  taxableCents: number;
  /** Paid parental leave (STP type P): exempt in every state, up to each state's cap. */
  parentalLeaveCents: number;
  /** Workers' compensation paid through payroll (type W): taxable in some states only. */
  workersCompCents: number;
};

/**
 * Taxable wages are what the employee is paid, including what they salary sacrifice, and the
 * super the employer pays for them. Paid parental leave is left out (each state exempts it, up to
 * a cap the person checks); workers' compensation stays in and is shown for checking.
 */
export function payslipWages(payslip: {
  gross: string;
  superAmount: string;
  lines: { kind: string; amount: string; stpCode?: string | null }[];
}): PayslipWages {
  let parental = 0;
  let workersComp = 0;
  for (const line of payslip.lines) {
    if (line.kind !== 'leave') continue;
    if (line.stpCode === 'P') parental += toCents(line.amount);
    if (line.stpCode === 'W') workersComp += toCents(line.amount);
  }
  return {
    taxableCents: toCents(payslip.gross) + toCents(payslip.superAmount) - parental,
    parentalLeaveCents: parental,
    workersCompCents: workersComp,
  };
}
