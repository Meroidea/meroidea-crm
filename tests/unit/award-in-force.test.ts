import { describe, expect, it } from 'vitest';

import {
  awardRatesOn,
  hourlyRateNow,
  moveForAge,
  sameRates,
  withRatesOn,
  type AwardRateRow,
} from '@/modules/hiring/award-in-force';
import type { AwardRateSchedule } from '@/modules/hiring/award-rates';

const schedule = (minimumHourly: string | null, extra: Partial<AwardRateSchedule> = {}) =>
  ({
    awardCode: 'MA000119',
    classificationRef: '1',
    employment: 'full_time',
    employeeKind: 'adult',
    baseHourly: minimumHourly,
    baseWeekly: null,
    minimumHourly,
    minimumBasis: '',
    groups: [],
    dayRates: null,
    allowances: [{ name: 'Meal', amount: '17.00', frequency: null, clause: null }],
    operativeFrom: '2026-07-01',
    fetchedOn: '2026-07-01',
    ...extra,
  }) satisfies AwardRateSchedule;

const row = (over: Partial<AwardRateRow>): AwardRateRow => ({
  contractId: 'c1',
  awardCode: 'MA000119',
  awardName: 'Award',
  classificationRef: '1',
  classification: 'Adult: Level 1',
  schedule: schedule('30.00'),
  effectiveFrom: '2027-07-01',
  reason: 'award_change',
  createdAt: new Date('2027-07-01T00:00:00Z'),
  ...over,
});

const terms = {
  id: 'c1',
  employmentType: 'full_time' as const,
  payBasis: 'hourly' as const,
  payRate: '28.00',
  awardCode: 'MA000119',
  awardName: 'Award',
  classification: 'Adult: Level 1',
  classificationRef: '1',
  belowMinimumReason: null,
  rateSchedule: schedule('27.00'),
};

describe('which award rates apply on a day (ADR-140)', () => {
  it('starts an award increase with the first full pay period on or after its date', () => {
    const rows = [row({})];
    expect(awardRatesOn(rows, 'c1', '2027-06-30')).toBeNull();
    // A pay period that began on Monday 28 June keeps the old rates to its end.
    expect(awardRatesOn(rows, 'c1', '2027-07-02', '2027-06-28')).toBeNull();
    expect(awardRatesOn(rows, 'c1', '2027-07-05', '2027-07-05')).toBe(rows[0]);
  });

  it('moves someone up on their birthday, even inside a pay period', () => {
    const rows = [row({ reason: 'birthday', effectiveFrom: '2027-03-10' })];
    expect(awardRatesOn(rows, 'c1', '2027-03-09', '2027-03-08')).toBeNull();
    expect(awardRatesOn(rows, 'c1', '2027-03-10', '2027-03-08')).toBe(rows[0]);
  });

  it('uses the newest of two rows for the same day, and never another contract’s', () => {
    const newer = row({ createdAt: new Date('2027-07-02T00:00:00Z') });
    const other = row({ contractId: 'c2', effectiveFrom: '2027-08-01' });
    expect(awardRatesOn([row({}), newer, other], 'c1', '2027-09-01')).toBe(newer);
  });

  it('pays the award minimum once it passes the agreed rate, and not before', () => {
    expect(withRatesOn(terms, [row({})], '2027-06-30').payRate).toBe('28.00');
    expect(withRatesOn(terms, [row({})], '2027-07-01').payRate).toBe('30.00');
    expect(hourlyRateNow({ ...terms, payRate: '31.00' }, schedule('30.00'))).toEqual({
      rate: '31.00',
      raised: false,
    });
  });

  it('leaves alone a salary, a contractor and a lower rate agreed for a recorded reason', () => {
    const now = schedule('30.00');
    expect(hourlyRateNow({ ...terms, payBasis: 'annual' }, now).raised).toBe(false);
    expect(hourlyRateNow({ ...terms, employmentType: 'contractor' }, now).raised).toBe(false);
    expect(hourlyRateNow({ ...terms, belowMinimumReason: 'Supported wage' }, now).raised).toBe(
      false,
    );
  });

  it('notices a changed allowance but not a new reading of the same rates', () => {
    const a = schedule('30.00');
    expect(sameRates(a, { ...a, fetchedOn: '2027-01-01', operativeFrom: '2027-01-01' })).toBe(true);
    expect(sameRates(a, { ...a, allowances: [{ ...a.allowances[0]!, amount: '18.00' }] })).toBe(
      false,
    );
    expect(sameRates(null, a)).toBe(false);
  });
});

// The label shapes the pay database uses for these awards.
const LEVELS = [
  { ref: 'a1', kind: 'adult' as const, label: 'Adult: Level 1 — Kitchen attendant grade 1' },
  { ref: 'a2', kind: 'adult' as const, label: 'Adult: Level 2 — Cook grade 1' },
  { ref: 'j17', kind: 'junior' as const, label: 'Junior: Level 1 — 17 years of age' },
  { ref: 'j18', kind: 'junior' as const, label: 'Junior: Level 1 — 18 years of age' },
  { ref: 'k18', kind: 'junior' as const, label: 'Junior: Level 2 — 18 years of age' },
  { ref: 'j20', kind: 'junior' as const, label: 'Junior: 20 years of age — Level 1' },
];

describe('moving up from a junior rate', () => {
  const j17 = LEVELS[2]!;
  const born = { dateOfBirth: '2009-03-10', workingSince: '2026-01-05' };

  it('stays until the birthday, then takes the same job at the new age from that day', () => {
    expect(moveForAge(j17, LEVELS, born, '2027-03-09')).toEqual({ to: 'stay' });
    expect(moveForAge(j17, LEVELS, born, '2027-03-12')).toEqual({
      to: 'level',
      level: LEVELS[3],
      since: '2027-03-10',
    });
  });

  it('takes the adult rate when no junior one covers their age', () => {
    expect(moveForAge(j17, LEVELS, born, '2028-05-01')).toMatchObject({
      to: 'level',
      level: { ref: 'a1' },
    });
    expect(moveForAge(LEVELS[5]!, LEVELS, born, '2030-03-10')).toMatchObject({
      level: { ref: 'a1' },
      since: '2030-03-10',
    });
  });

  it('moves up after six months where the award says so', () => {
    const label = 'Junior: Retail Employee Level 1 — 18 years of age and employed by the employer';
    const levels = [
      { ref: 'x', kind: 'junior' as const, label: `${label} for 6 months or less` },
      { ref: 'y', kind: 'junior' as const, label: `${label} for more than 6 months` },
    ];
    const person = { dateOfBirth: '2008-06-01', workingSince: '2026-08-31' };
    expect(moveForAge(levels[0]!, levels, person, '2027-02-27')).toEqual({ to: 'stay' });
    expect(moveForAge(levels[0]!, levels, person, '2027-03-31')).toMatchObject({
      level: { ref: 'y' },
      since: '2027-02-28',
    });
  });

  it('asks rather than guesses when two levels share a name, or no age is recorded', () => {
    const twin = { ...LEVELS[3]!, ref: 'twin' };
    // It still says from when, so the level an admin picks starts on the birthday.
    expect(moveForAge(j17, [...LEVELS, twin], born, '2027-03-12')).toMatchObject({
      to: 'ask',
      since: '2027-03-10',
    });
    expect(moveForAge(j17, LEVELS, { ...born, dateOfBirth: null }, '2027-03-12').to).toBe('ask');
  });
});
