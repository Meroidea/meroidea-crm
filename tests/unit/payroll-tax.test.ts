import { describe, expect, it } from 'vitest';

import {
  daysInFinancialYear,
  fullDeductionCents,
  payrollTax,
  rulesFor,
  type StateRules,
} from '@/modules/payroll/payroll-tax';

const M = 100_000_000;
const YEAR = '2026-07-01';
const rules = (state: Parameters<typeof rulesFor>[0]) => rulesFor(state, YEAR)!;
const confirmed = (state: Parameters<typeof rulesFor>[0]) => rules(state) as StateRules;

const annual = (
  state: Parameters<typeof rulesFor>[0],
  stateCents: number,
  australianCents = stateCents,
  extra: Partial<Parameters<typeof payrollTax>[0]> = {},
) =>
  payrollTax({
    rules: rules(state),
    stateCents,
    australianCents,
    australianAnnualCents: australianCents,
    period: { kind: 'year' },
    ...extra,
  });

describe('NSW', () => {
  it('taxes wages above $1.2 million at 5.45%', () => {
    expect(annual('NSW', 2 * M)).toMatchObject({
      status: 'computed',
      deductionCents: 1.2 * M,
      taxCents: 4_360_000,
    });
  });

  it('shares the threshold by NSW’s part of Australian wages (Revenue NSW’s example)', () => {
    // $1,200,000 × ($900,000 ÷ $3,000,000) = $360,000.
    expect(annual('NSW', 0.9 * M, 3 * M)).toMatchObject({
      deductionCents: 0.36 * M,
      taxCents: 2_943_000,
    });
  });

  it('gives a 31-day month its days’ share of the threshold', () => {
    const month = payrollTax({
      rules: rules('NSW'),
      stateCents: 0.2 * M,
      australianCents: 0.2 * M,
      australianAnnualCents: 2.4 * M,
      period: { kind: 'month', days: 31, daysInYear: 365 },
    });
    // $101,918 on Revenue NSW's 2026–27 table.
    expect(month).toMatchObject({ deductionCents: 10_191_781, taxCents: 534_548 });
  });
});

describe('Victoria', () => {
  it('halves the deduction’s fall above $3 million, to nothing at $5 million', () => {
    expect(fullDeductionCents(confirmed('VIC'), 2 * M)).toBe(1 * M);
    expect(fullDeductionCents(confirmed('VIC'), 4 * M)).toBe(0.5 * M);
    expect(fullDeductionCents(confirmed('VIC'), 5 * M)).toBe(0);
    expect(annual('VIC', 4 * M)).toMatchObject({ taxCents: 16_975_000 });
  });

  it('applies the regional rate when asked, and flags the surcharges it does not work out', () => {
    expect(annual('VIC', 2 * M, 2 * M, { concession: true })).toMatchObject({
      basisPoints: 121.25,
      taxCents: 1_212_500,
    });
    const large = annual('VIC', 12 * M);
    expect(large.status === 'computed' && large.warnings[0]).toMatch(/surcharge/);
  });

  it('takes a flat twelfth of the deduction each month', () => {
    const month = payrollTax({
      rules: rules('VIC'),
      stateCents: 0.2 * M,
      australianCents: 0.2 * M,
      australianAnnualCents: 2.4 * M,
      period: { kind: 'month', days: 31, daysInYear: 365 },
    });
    expect(month).toMatchObject({ deductionCents: 8_333_333 });
  });
});

describe('Queensland', () => {
  it('reduces the threshold by $1 for every $7, and charges 4.95% above $6.5 million', () => {
    expect(annual('QLD', 2 * M)).toMatchObject({ deductionCents: 1.2 * M, taxCents: 3_800_000 });
    expect(annual('QLD', 7 * M)).toMatchObject({
      basisPoints: 495,
      deductionCents: 48_571_429,
      taxCents: 32_245_714,
    });
    expect(fullDeductionCents(confirmed('QLD'), 10.4 * M)).toBe(0);
  });
});

describe('Western Australia', () => {
  it('reduces the threshold by $2 for every $13 above $1 million', () => {
    expect(annual('WA', 3 * M)).toMatchObject({ deductionCents: 69_230_769, taxCents: 12_692_308 });
    expect(fullDeductionCents(confirmed('WA'), 7.5 * M)).toBe(0);
  });
});

describe('South Australia', () => {
  it('is nil to $1.5 million, sends the variable band to RevenueSA, and is 4.95% above', () => {
    expect(annual('SA', 1.4 * M)).toMatchObject({ status: 'computed', taxCents: 0 });
    expect(annual('SA', 1.6 * M).status).toBe('not_computed');
    expect(annual('SA', 2 * M)).toMatchObject({ deductionCents: 0.6 * M, taxCents: 6_930_000 });
  });

  it('shares the $600,000 deduction (RevenueSA’s example)', () => {
    // SA wages $700,000 of $2.1 million Australian wages: deduction $200,000.
    expect(annual('SA', 0.7 * M, 2.1 * M)).toMatchObject({
      deductionCents: 0.2 * M,
      taxCents: 2_475_000,
    });
  });
});

describe('states without confirmed figures', () => {
  it('works nothing out until the business enters its rate and threshold', () => {
    expect(annual('TAS', 2 * M).status).toBe('not_computed');
    expect(
      annual('TAS', 2 * M, 2 * M, { entered: { thresholdCents: 1.25 * M, basisPoints: 400 } }),
    ).toMatchObject({ status: 'computed', taxCents: 3_000_000 });
  });
});

describe('the financial year', () => {
  it('counts 29 February', () => {
    expect(daysInFinancialYear('2026-07-01')).toBe(365);
    expect(daysInFinancialYear('2027-07-01')).toBe(366);
  });

  it('refuses state wages above Australian wages', () => {
    expect(annual('NSW', 2 * M, 1 * M).status).toBe('not_computed');
  });
});
