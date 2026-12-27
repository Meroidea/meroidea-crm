import { describe, expect, it } from 'vitest';

import {
  ageAt,
  ageProblem,
  classificationsFor,
  juniorBand,
  minimumSalary,
  monthsBetween,
} from '@/modules/hiring/award-choice';
import { isBelowMinimum, type OfferTerms } from '@/modules/hiring/compliance';

const junior = (label: string) => ({ kind: 'junior' as const, label: `Junior: ${label}` });

describe('junior rates', () => {
  it('reads the ages in the Commission’s wordings', () => {
    expect(juniorBand('Level 1 — 17 years')).toMatchObject({ youngest: 17, oldest: 17 });
    expect(juniorBand('17 years of age')).toMatchObject({ youngest: 17, oldest: 17 });
    expect(juniorBand('At 18 years')).toMatchObject({ youngest: 18, oldest: 18 });
    expect(juniorBand('17 years—70')).toMatchObject({ youngest: 17, oldest: 17 });
    expect(juniorBand('Under 16 years')).toMatchObject({ youngest: null, oldest: 15 });
    expect(juniorBand('Provisional IR—under 18 years')).toMatchObject({ oldest: 17 });
    expect(
      juniorBand('20 years of age and employed by the employer for 6 months or less'),
    ).toMatchObject({ oldest: 20, service: 'first_six_months' });
    expect(
      juniorBand('20 years of age and employed by the employer for more than 6 months').service,
    ).toBe('after_six_months');
    expect(juniorBand('90% of equivalent adult rate')).toEqual({
      oldest: null,
      youngest: null,
      service: null,
    });
  });

  it('refuses one that is too low for someone’s age, or without their date of birth', () => {
    expect(ageProblem(junior('17 years'), 17, 0)).toBeNull();
    expect(ageProblem(junior('17 years'), 18, 0)).toMatch(/too low/);
    expect(ageProblem(junior('90% of equivalent adult rate'), 21, 0)).toMatch(/too low/);
    expect(ageProblem(junior('17 years'), null, 0)).toMatch(/date of birth/);
    expect(ageProblem(junior('20 years, 6 months or less'), 20, 6)).toMatch(/six months/);
    // Paying someone more than their age needs is always allowed.
    expect(ageProblem(junior('18 years'), 16, 0)).toBeNull();
    expect(ageProblem({ kind: 'adult', label: 'Adult: Level 1' }, 16, 0)).toBeNull();
  });

  it('offers a person only the junior rates for their own age', () => {
    const options = [
      { kind: 'adult' as const, label: 'Adult: Level 1' },
      junior('16 years'),
      junior('17 years'),
      junior('Under 16 years'),
      junior('17 years of age, more than 6 months'),
    ];
    const labels = (age: number | null, months: number) =>
      classificationsFor(options, age, months).map((option) => option.label);
    expect(labels(17, 0)).toEqual(['Adult: Level 1', 'Junior: 17 years']);
    expect(labels(17, 7)).toHaveLength(3);
    expect(labels(30, 0)).toEqual(['Adult: Level 1']);
    expect(labels(null, 0)).toHaveLength(5);
  });

  it('counts age and service to the day', () => {
    expect(ageAt('2010-06-02', '2028-06-01')).toBe(17);
    expect(ageAt('2010-06-02', '2028-06-02')).toBe(18);
    expect(ageAt('', '2028-06-02')).toBeNull();
    expect(monthsBetween('2026-01-15', '2026-07-14')).toBe(5);
    expect(monthsBetween('2026-01-15', '2026-07-15')).toBe(6);
  });
});

describe('the least a salary can be', () => {
  const terms: OfferTerms = {
    employmentType: 'full_time',
    startDate: '2031-01-01',
    endDate: null,
    hoursPerWeek: '38',
    payBasis: 'annual',
    payRate: '0',
    awardCode: 'MA000002',
    classification: 'Level 2',
    minimumRate: '26.55',
    belowMinimumReason: null,
    contractorAbn: null,
  };
  it('is exactly the point the offer check accepts', () => {
    for (const [rate, hours] of [
      ['26.55', '38'],
      ['31.07', '22.5'],
      ['24.95', '37.33'],
    ] as const) {
      const salary = minimumSalary(rate, hours) ?? '';
      const at = { ...terms, minimumRate: rate, hoursPerWeek: hours };
      expect(isBelowMinimum({ ...at, payRate: salary })).toBe(false);
      expect(isBelowMinimum({ ...at, payRate: (Number(salary) - 0.01).toFixed(2) })).toBe(true);
    }
  });
  it('is the salary the award publishes, where it publishes one', () => {
    const published = { ...terms, minimumRate: '30.37', minimumAnnual: '60000.00' };
    expect(isBelowMinimum({ ...published, payRate: '60000' })).toBe(false);
    expect(isBelowMinimum({ ...published, payRate: '59999' })).toBe(true);
    expect(isBelowMinimum({ ...published, hoursPerWeek: '19', payRate: '30000' })).toBe(false);
  });
});
