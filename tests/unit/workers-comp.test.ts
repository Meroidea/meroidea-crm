import { describe, expect, it } from 'vitest';

import type { PayslipLine } from '@/modules/payroll/lines';
import {
  addPayslipWages,
  declaredCents,
  emptyBreakdown,
  policyPeriods,
  premiumEstimateCents,
  schemeFor,
} from '@/modules/payroll/workers-comp';

const line = (kind: PayslipLine['kind'], amount: string, stpCode?: string): PayslipLine => ({
  title: kind,
  kind,
  minutes: null,
  units: null,
  rate: amount,
  multiplier: null,
  amount,
  superable: true,
  clause: null,
  ...(stpCode ? { stpCode } : {}),
});

describe('wage parts', () => {
  const breakdown = addPayslipWages(emptyBreakdown(), {
    gross: '2010.00',
    superAmount: '200.00',
    lines: [
      line('ordinary', '1000.00'),
      line('penalty', '100.00'),
      line('overtime', '150.00'),
      line('allowance', '20.00'),
      line('bonus', '200.00'),
      line('leave', '300.00', 'O'),
      line('leave', '90.00', 'C'),
      line('leave', '50.00', 'P'),
      line('leave', '100.00', 'W'),
      line('salary_sacrifice', '100.00', 'S'),
      line('deduction', '25.00', 'F'),
    ],
  });

  it('splits pay into the parts insurers’ definitions differ on, counting salary sacrifice once', () => {
    expect(breakdown).toEqual({
      ordinary: 110_000,
      overtime: 15_000,
      allowances: 2_000,
      bonuses: 20_000,
      directorsFees: 0,
      leaveTaken: 30_000,
      leavePaidOut: 9_000,
      parentalLeave: 5_000,
      workersComp: 10_000,
      superGuarantee: 20_000,
    });
  });

  it('declares in NSW everything but workers’ compensation, and flags parental leave', () => {
    const nsw = schemeFor('NSW');
    expect(nsw.confirmed).toBe(true);
    expect(nsw.unconfirmed).toEqual(['parentalLeave']);
    // All parts (2,210.00 + 0) less workers' compensation (100) and parental leave (50).
    expect(declaredCents(breakdown, new Set(nsw.included))).toBe(206_000);
    expect(schemeFor('VIC').confirmed).toBe(false);
  });

  it('treats a payslip without pay lines as ordinary pay', () => {
    const old = addPayslipWages(emptyBreakdown(), {
      gross: '3000.00',
      superAmount: '360.00',
      lines: [],
    });
    expect(old.ordinary).toBe(300_000);
    expect(old.superGuarantee).toBe(36_000);
  });
});

describe('policy years and premiums', () => {
  it('lists policy years, newest first', () => {
    expect(policyPeriods(7, '2026-11-30', 2)).toEqual([
      { start: '2026-07-01', end: '2027-06-30' },
      { start: '2025-07-01', end: '2026-06-30' },
    ]);
    expect(policyPeriods(1, '2026-11-30', 1)).toEqual([{ start: '2026-01-01', end: '2026-12-31' }]);
  });

  it('estimates a premium at the insurer’s rate', () => {
    expect(premiumEstimateCents(10_000_000, 150)).toBe(150_000);
  });
});
