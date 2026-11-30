import { describe, expect, it } from 'vitest';

import {
  fbtDueDates,
  fbtReturn,
  fbtYearDates,
  fbtYearOf,
  grossValueCents,
  ratesFor,
  taxableValueCents,
} from '@/modules/books/fbt';

const rates = ratesFor(2026)!;

describe('the FBT year', () => {
  it('runs 1 April to 31 March and is due 21 May (25 June through an agent)', () => {
    expect(fbtYearOf('2026-03-31')).toBe(2025);
    expect(fbtYearOf('2026-04-01')).toBe(2026);
    expect(fbtYearDates(2026)).toEqual({ start: '2026-04-01', end: '2027-03-31', days: 365 });
    expect(fbtYearDates(2027).days).toBe(366);
    expect(fbtDueDates(2026)).toEqual({ self: '2027-05-21', agent: '2027-06-25' });
    expect(ratesFor(2026)?.benchmarkBasisPoints).toBe(827);
    expect(ratesFor(2025)?.benchmarkBasisPoints).toBe(862);
    expect(ratesFor(2020)).toBeNull();
  });
});

describe('taxable values', () => {
  it('takes 20% of a car’s base value for the days it was available', () => {
    const car = { baseValueCents: 4_500_000, daysAvailable: 365, heldFourYears: false };
    expect(grossValueCents('car_statutory', { car }, rates, 365)).toBe(900_000);
    // Held four full FBT years: a third off the base value; 200 days available.
    expect(
      grossValueCents(
        'car_statutory',
        { car: { ...car, heldFourYears: true, daysAvailable: 200 } },
        rates,
        365,
      ),
    ).toBe(328_767);
  });

  it('takes the private share of a car’s operating costs', () => {
    expect(
      grossValueCents(
        'car_operating',
        { operating: { operatingCostsCents: 1_000_000, businessUsePercent: 60 } },
        rates,
        365,
      ),
    ).toBe(400_000);
  });

  it('charges a loan the benchmark rate less the rate it carries', () => {
    expect(
      grossValueCents(
        'loan',
        { loan: { balanceCents: 10_000_000, actualRateBasisPoints: 300, days: 365 } },
        rates,
        365,
      ),
    ).toBe(527_000);
    expect(
      grossValueCents(
        'loan',
        { loan: { balanceCents: 10_000_000, actualRateBasisPoints: 900, days: 365 } },
        rates,
        365,
      ),
    ).toBe(0);
  });

  it('takes off what the employee paid, never below nothing', () => {
    expect(taxableValueCents(900_000, 100_000)).toBe(800_000);
    expect(taxableValueCents(100_000, 200_000)).toBe(0);
  });
});

describe('the return', () => {
  it('grosses up type 1 and type 2 benefits and reports people over $2,000', () => {
    const result = fbtReturn(
      [
        {
          recipient: 'Ava Example',
          category: 'car_statutory',
          gstCreditable: true,
          taxableCents: 800_000,
        },
        { recipient: 'Ava Example', category: 'loan', gstCreditable: false, taxableCents: 527_000 },
        // Meal entertainment is taxed but not reported.
        {
          recipient: 'Ava Example',
          category: 'meal_entertainment',
          gstCreditable: false,
          taxableCents: 50_000,
        },
        {
          recipient: 'Ben Example',
          category: 'expense_payment',
          gstCreditable: false,
          taxableCents: 150_000,
        },
      ],
      rates,
    );
    expect(result).toMatchObject({ type1Cents: 800_000, type2Cents: 727_000 });
    // 800,000 × 2.0802 + 727,000 × 1.8868 = 1,664,160 + 1,371,704 = 3,035,864; FBT 47%.
    expect(result.taxableAmountCents).toBe(3_035_864);
    expect(result.fbtCents).toBe(1_426_856);
    // Ava: (800,000 + 527,000) × 1.8868. Ben is under $2,000.
    expect(result.reportable).toEqual([
      { recipient: 'Ava Example', taxableCents: 1_327_000, amountCents: 2_503_784 },
    ]);
  });
});
