import { describe, expect, it } from 'vitest';

import {
  addBusinessDays,
  businessDaysLate,
  contributionState,
  easterSunday,
  isBusinessDay,
  nationalHolidays,
  quarterlyDueDate,
  superDueDate,
  unlistedHolidays,
} from '@/modules/payroll/payday-super';

describe('national holidays missing from a business’s list', () => {
  it('names only the ones worked and not listed', () => {
    expect(
      unlistedHolidays(
        ['2026-12-26', '2026-12-25', '2026-12-25', '2026-12-24'],
        new Set(['2026-12-26']),
      ),
    ).toEqual(['2026-12-25']);
    expect(unlistedHolidays(['2027-03-26', '2027-03-27'], new Set())).toEqual(['2027-03-26']);
  });
});

describe('business days', () => {
  it('finds Easter', () => {
    expect(easterSunday(2025)).toBe('2025-04-20');
    expect(easterSunday(2026)).toBe('2026-04-05');
    expect(easterSunday(2027)).toBe('2027-03-28');
    expect(easterSunday(2038)).toBe('2038-04-25');
  });

  it('skips weekends and the holidays every state keeps on the day', () => {
    expect([...nationalHolidays(2026)].sort()).toEqual([
      '2026-01-01',
      '2026-01-26',
      '2026-04-03',
      '2026-04-06',
      '2026-04-25',
      '2026-12-25',
      '2026-12-26',
    ]);
    expect(isBusinessDay('2026-11-28')).toBe(false); // Saturday
    expect(isBusinessDay('2026-12-25')).toBe(false);
    // A substitute day is not skipped: that can only make the due date earlier.
    expect(isBusinessDay('2026-12-28')).toBe(true);
    expect(isBusinessDay('2026-11-30')).toBe(true);
  });

  it('counts payday as day 0', () => {
    expect(addBusinessDays('2026-11-25', 7)).toBe('2026-12-04');
    expect(addBusinessDays('2026-12-18', 7)).toBe('2026-12-30');
    expect(addBusinessDays('2027-03-25', 7)).toBe('2027-04-07');
  });
});

describe('when super is due', () => {
  it('is 7 business days after payday from 1 July 2026', () => {
    expect(superDueDate('2026-11-25', false)).toEqual({ due: '2026-12-04', rule: 'payday' });
    expect(superDueDate('2026-07-01', false)).toEqual({ due: '2026-07-10', rule: 'payday' });
  });

  it('gives a new employee’s first contribution 20 business days', () => {
    expect(superDueDate('2026-11-25', true)).toEqual({
      due: '2026-12-23',
      rule: 'first_contribution',
    });
  });

  it('was quarterly before then, 28 days after the quarter', () => {
    expect(superDueDate('2026-05-10', true)).toEqual({ due: '2026-07-28', rule: 'quarterly' });
    expect(quarterlyDueDate('2025-11-10')).toBe('2026-01-28');
    expect(quarterlyDueDate('2026-03-02')).toBe('2026-04-28');
    // 28 October 2023 was a Saturday.
    expect(quarterlyDueDate('2023-08-01')).toBe('2023-10-30');
  });
});

describe('where a contribution is up to', () => {
  const due = '2026-12-04';

  it('is due, then overdue, until paid', () => {
    expect(
      contributionState({ owedCents: 100, payments: [], due, today: '2026-12-04' }).state,
    ).toBe('due');
    expect(
      contributionState({ owedCents: 100, payments: [], due, today: '2026-12-05' }).state,
    ).toBe('overdue');
  });

  it('is on time only when the fund received all of it by the due date', () => {
    expect(
      contributionState({
        owedCents: 100,
        payments: [{ cents: 100, receivedOn: '2026-12-04' }],
        due,
        today: '2026-12-10',
      }),
    ).toEqual({ state: 'paid_on_time', outstandingCents: 0, lastReceived: '2026-12-04' });
    expect(
      contributionState({
        owedCents: 100,
        payments: [
          { cents: 60, receivedOn: '2026-12-01' },
          { cents: 40, receivedOn: '2026-12-07' },
        ],
        due,
        today: '2026-12-10',
      }).state,
    ).toBe('paid_late');
    expect(
      contributionState({
        owedCents: 100,
        payments: [{ cents: 100, receivedOn: null }],
        due,
        today: '2026-12-03',
      }).state,
    ).toBe('awaiting_receipt');
  });

  it('shows what is still owed on a part payment', () => {
    expect(
      contributionState({
        owedCents: 100,
        payments: [{ cents: 30, receivedOn: '2026-12-01' }],
        due,
        today: '2026-12-08',
      }),
    ).toEqual({ state: 'part_paid_overdue', outstandingCents: 70, lastReceived: '2026-12-01' });
  });

  it('counts business days late', () => {
    expect(businessDaysLate('2026-12-04', '2026-12-04')).toBe(0);
    expect(businessDaysLate('2026-12-04', '2026-12-07')).toBe(1);
  });
});
