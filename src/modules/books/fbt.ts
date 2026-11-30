/**
 * The fringe benefits tax return (ADR-104). Pure: tested on its own (tests/unit/fbt.test.ts).
 * Amounts are integer cents.
 *
 * FBT years run 1 April to 31 March and are named by the year they start in (2026 is 1 April 2026
 * to 31 March 2027). Rates and thresholds are kept per year with their sources. The return is due
 * 21 May after the year when the business lodges, or 25 June when a tax agent lodges it
 * electronically.
 *
 * - Type 1 benefits are those the employer can claim GST credits for (gross-up 2.0802); type 2 the
 *   rest (1.8868). FBT is 47% of the grossed-up total.
 * - A person's reportable fringe benefits amount is their benefits' taxable value grossed up at the
 *   type 2 rate, when the taxable value is more than $2,000 in the year. Meal entertainment and car
 *   parking are excluded benefits and not reported.
 */

export type FbtYearRates = {
  /** The year it starts in: 2026 is 1 April 2026 to 31 March 2027. */
  year: number;
  /** Hundredths of a percent: 47% is 4700. */
  rateBasisPoints: number;
  /** Ten-thousandths: 2.0802 is 20802. */
  type1GrossUp: number;
  type2GrossUp: number;
  /** Basis points: 8.27% is 827. */
  benchmarkBasisPoints: number;
  carParkingThresholdCents: number;
  sources: string[];
};

/**
 * Confirmed from several tax publishers that quote the ATO's FBT rates and thresholds page (the
 * ATO's site refused automated reading): 2026–27 benchmark interest rate 8.27% and car parking
 * threshold $11.48, after 8.62% and $11.03 in 2025–26; FBT rate and gross-up rates unchanged.
 */
export const FBT_RATES: FbtYearRates[] = [
  {
    year: 2026,
    rateBasisPoints: 4700,
    type1GrossUp: 20802,
    type2GrossUp: 18868,
    benchmarkBasisPoints: 827,
    carParkingThresholdCents: 1148,
    sources: [
      'https://www.ato.gov.au/tax-rates-and-codes/fringe-benefits-tax-rates-and-thresholds',
    ],
  },
  {
    year: 2025,
    rateBasisPoints: 4700,
    type1GrossUp: 20802,
    type2GrossUp: 18868,
    benchmarkBasisPoints: 862,
    carParkingThresholdCents: 1103,
    sources: [
      'https://www.ato.gov.au/tax-rates-and-codes/fringe-benefits-tax-rates-and-thresholds',
    ],
  },
];

export const REPORTABLE_THRESHOLD_CENTS = 200_000;
/** Statutory formula: 20% of the car's base value, whatever the distance. */
export const STATUTORY_BASIS_POINTS = 2000;

export const FBT_CATEGORIES = {
  car_statutory: { label: 'Car (statutory formula)', reportable: true },
  car_operating: { label: 'Car (operating cost method)', reportable: true },
  loan: { label: 'Loan', reportable: true },
  expense_payment: { label: 'Expense payment', reportable: true },
  housing: { label: 'Housing', reportable: true },
  living_away: { label: 'Living-away-from-home allowance', reportable: true },
  property: { label: 'Property', reportable: true },
  residual: { label: 'Residual (other benefits)', reportable: true },
  board: { label: 'Board', reportable: true },
  debt_waiver: { label: 'Debt waiver', reportable: true },
  meal_entertainment: { label: 'Meal entertainment', reportable: false },
  car_parking: { label: 'Car parking', reportable: false },
} as const;
export type FbtCategory = keyof typeof FBT_CATEGORIES;

export function fbtYearDates(year: number): { start: string; end: string; days: number } {
  const leap = ((year + 1) % 4 === 0 && (year + 1) % 100 !== 0) || (year + 1) % 400 === 0;
  return { start: `${year}-04-01`, end: `${year + 1}-03-31`, days: leap ? 366 : 365 };
}

export function fbtYearOf(date: string): number {
  const year = Number(date.slice(0, 4));
  return Number(date.slice(5, 7)) >= 4 ? year : year - 1;
}

export function fbtDueDates(year: number): { self: string; agent: string } {
  return { self: `${year + 1}-05-21`, agent: `${year + 1}-06-25` };
}

export const ratesFor = (year: number) => FBT_RATES.find((rates) => rates.year === year) ?? null;

const halfUp = (numerator: bigint, denominator: bigint) =>
  Number((numerator * 2n + denominator) / (denominator * 2n));

export type CarStatutoryInputs = {
  baseValueCents: number;
  daysAvailable: number;
  /** Held for four full FBT years at 1 April: the base value is reduced by a third. */
  heldFourYears: boolean;
};
export type CarOperatingInputs = { operatingCostsCents: number; businessUsePercent: number };
export type LoanInputs = { balanceCents: number; actualRateBasisPoints: number; days: number };

/**
 * Taxable value before employee contributions, by category. Other categories are entered as
 * their taxable value already worked out (after any otherwise-deductible reduction).
 */
export function grossValueCents(
  category: FbtCategory,
  inputs: {
    car?: CarStatutoryInputs;
    operating?: CarOperatingInputs;
    loan?: LoanInputs;
    valueCents?: number;
  },
  rates: FbtYearRates,
  daysInYear: number,
): number {
  if (category === 'car_statutory') {
    const car = inputs.car!;
    const base = car.heldFourYears
      ? halfUp(BigInt(car.baseValueCents) * 2n, 3n)
      : car.baseValueCents;
    return halfUp(
      BigInt(base) * BigInt(STATUTORY_BASIS_POINTS) * BigInt(car.daysAvailable),
      10_000n * BigInt(daysInYear),
    );
  }
  if (category === 'car_operating') {
    const op = inputs.operating!;
    const privatePercent = Math.max(0, Math.min(100, 100 - op.businessUsePercent));
    return halfUp(
      BigInt(op.operatingCostsCents) * BigInt(Math.round(privatePercent * 100)),
      10_000n,
    );
  }
  if (category === 'loan') {
    const loan = inputs.loan!;
    const gap = Math.max(rates.benchmarkBasisPoints - loan.actualRateBasisPoints, 0);
    return halfUp(
      BigInt(loan.balanceCents) * BigInt(gap) * BigInt(loan.days),
      10_000n * BigInt(daysInYear),
    );
  }
  return inputs.valueCents ?? 0;
}

/** Taxable value: the gross value less what the employee paid towards it, never below nothing. */
export const taxableValueCents = (grossCents: number, contributionCents: number) =>
  Math.max(grossCents - contributionCents, 0);

export type FbtBenefitValue = {
  recipient: string;
  category: FbtCategory;
  gstCreditable: boolean;
  taxableCents: number;
};

export type FbtReturn = {
  type1Cents: number;
  type2Cents: number;
  /** Fringe benefits taxable amount: type 1 × 2.0802 plus type 2 × 1.8868. */
  taxableAmountCents: number;
  fbtCents: number;
  reportable: { recipient: string; taxableCents: number; amountCents: number }[];
};

export function fbtReturn(benefits: FbtBenefitValue[], rates: FbtYearRates): FbtReturn {
  let type1 = 0;
  let type2 = 0;
  const byRecipient = new Map<string, number>();
  for (const benefit of benefits) {
    if (benefit.gstCreditable) type1 += benefit.taxableCents;
    else type2 += benefit.taxableCents;
    if (FBT_CATEGORIES[benefit.category].reportable) {
      const key = benefit.recipient.trim();
      byRecipient.set(key, (byRecipient.get(key) ?? 0) + benefit.taxableCents);
    }
  }
  const grossed1 = halfUp(BigInt(type1) * BigInt(rates.type1GrossUp), 10_000n);
  const grossed2 = halfUp(BigInt(type2) * BigInt(rates.type2GrossUp), 10_000n);
  const taxableAmount = grossed1 + grossed2;
  return {
    type1Cents: type1,
    type2Cents: type2,
    taxableAmountCents: taxableAmount,
    fbtCents: halfUp(BigInt(taxableAmount) * BigInt(rates.rateBasisPoints), 10_000n),
    reportable: [...byRecipient.entries()]
      .filter(([, cents]) => cents > REPORTABLE_THRESHOLD_CENTS)
      .map(([recipient, cents]) => ({
        recipient,
        taxableCents: cents,
        amountCents: halfUp(BigInt(cents) * BigInt(rates.type2GrossUp), 10_000n),
      }))
      .sort((a, b) => a.recipient.localeCompare(b.recipient)),
  };
}
