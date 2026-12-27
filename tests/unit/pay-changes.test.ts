import { describe, expect, it } from 'vitest';

import {
  agreementOn,
  changeWording,
  currentAgreement,
  termChanges,
  upcomingCycles,
  type PayTerms,
} from '@/modules/hiring/pay-changes';

const row = (id: string, startDate: string, status = 'accepted', signed = '2026-01-01') => ({
  id,
  startDate,
  status,
  acceptedAt: status === 'accepted' ? new Date(signed) : null,
  createdAt: new Date(signed),
});

const terms: PayTerms = {
  employmentType: 'casual',
  positionTitle: 'Assistant',
  endDate: null,
  hoursPerWeek: null,
  payBasis: 'hourly',
  payRate: '35.50',
  currency: 'AUD',
  awardCode: null,
  awardName: null,
  classification: null,
};

describe('the agreement in force on a day', () => {
  const all = [
    row('hire', '2026-03-02'),
    row('raise', '2026-07-01'),
    row('open', '2026-05-01', 'sent'),
  ];

  it('is the accepted one that started most recently', () => {
    expect(agreementOn(all, '2026-06-30')?.id).toBe('hire');
    expect(agreementOn(all, '2026-07-01')?.id).toBe('raise');
  });

  it('is the first one before anything has started', () => {
    expect(agreementOn(all, '2026-01-01')?.id).toBe('hire');
  });

  it('is the one signed last when two start together', () => {
    const redone = [...all, row('redone', '2026-07-01', 'accepted', '2026-02-01')];
    expect(agreementOn(redone, '2026-08-01')?.id).toBe('redone');
  });

  it('falls back to the newest while none is accepted', () => {
    const offers = [
      row('old', '2026-03-02', 'declined'),
      row('new', '2026-04-06', 'sent', '2026-02-01'),
    ];
    expect(agreementOn(offers, '2026-05-01')).toBeNull();
    expect(currentAgreement(offers, '2026-05-01')?.id).toBe('new');
  });
});

describe('what a change says', () => {
  const after: PayTerms = {
    ...terms,
    employmentType: 'part_time',
    payRate: '40.00',
    hoursPerWeek: '20.00',
  };

  it('lists only what differs', () => {
    expect(termChanges(terms, terms)).toEqual([]);
    expect(termChanges(terms, after)).toEqual([
      { label: 'Employment type', from: 'Casual', to: 'Part-time' },
      { label: 'Pay', from: '$35.50 an hour', to: '$40.00 an hour' },
      { label: 'Hours', from: 'As offered', to: '20 a week' },
    ]);
  });

  it('puts the date, both rates and the need for two signatures in the wording', () => {
    const body = changeWording({
      employerName: 'Sample Co',
      employeeName: 'Ada Example',
      startDate: '2026-07-01',
      before: terms,
      after,
      reason: 'Regular hours',
      statements: [],
    });
    expect(body).toMatch(/From 1 July? 2026/);
    expect(body).toContain('$35.50 an hour → $40.00 an hour');
    expect(body).toContain('only once both of us have signed');
  });
});

describe('upcoming pay cycles', () => {
  it('follow on from the known one and never start too early', () => {
    const known = { from: '2026-11-02', days: 14 };
    expect(upcomingCycles(known, '2026-11-16', 2)).toEqual([
      { from: '2026-11-16', to: '2026-11-29' },
      { from: '2026-11-30', to: '2026-12-13' },
    ]);
    expect(upcomingCycles(known, '2026-11-17', 1)[0]?.from).toBe('2026-11-30');
  });
});
