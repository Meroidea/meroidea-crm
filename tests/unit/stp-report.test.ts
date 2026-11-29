import { describe, expect, it } from 'vitest';

import type { PayslipLine } from '@/modules/payroll/lines';
import {
  addPayslip,
  emptyYtd,
  finalisationDue,
  financialYearOf,
  mergeYtd,
  toCents,
  totalPaidCents,
} from '@/modules/payroll/stp-report';

const line = (
  kind: PayslipLine['kind'],
  amount: string,
  extra: Partial<PayslipLine> = {},
): PayslipLine => ({
  title: kind,
  kind,
  minutes: null,
  units: null,
  rate: amount,
  multiplier: null,
  amount,
  superable: true,
  clause: null,
  ...extra,
});

describe('STP Phase 2 year to date', () => {
  const payslip = {
    lines: [
      line('ordinary', '600.00'),
      line('penalty', '75.00'),
      line('overtime', '90.00', { superable: false }),
      line('leave', '228.00', { stpCode: 'O', leaveKind: 'annual' }),
      line('leave', '100.00', { stpCode: 'C', leaveKind: 'annual', superable: false }),
      line('bonus', '100.00'),
      line('allowance', '10.00', { stpCode: 'LD', superable: false }),
      line('allowance', '15.00', { title: 'Tool allowance', superable: false }),
      line('salary_sacrifice', '50.00', { stpCode: 'S' }),
      line('salary_sacrifice', '20.00', { stpCode: 'O' }),
      line('deduction', '12.00', { stpCode: 'F' }),
      line('deduction', '30.00', { stpCode: null }),
    ],
    gross: '1218.00',
    taxWithheld: '150.00',
    superAmount: '111.36',
  };

  it('breaks pay down by payment type, with gross before salary sacrifice', () => {
    const ytd = addPayslip(emptyYtd(), payslip);
    expect(ytd.grossCents).toBe(67_500);
    expect(ytd.overtimeCents).toBe(9_000);
    expect(ytd.bonusesCents).toBe(10_000);
    expect(ytd.paidLeaveCents).toEqual({ O: 22_800, C: 10_000 });
    // An allowance without a code takes the one its name suggests.
    expect(ytd.allowanceCents).toEqual({ LD: 1_000, TD: 1_500 });
    expect(ytd.salarySacrificeCents).toEqual({ S: 5_000, O: 2_000 });
    expect(ytd.rescCents).toBe(5_000);
    // A deduction STP does not cover is left out.
    expect(ytd.deductionCents).toEqual({ F: 1_200 });
    expect(ytd.paygWithheldCents).toBe(15_000);
    expect(ytd.superGuaranteeCents).toBe(11_136);
    // Ordinary 600 + penalty 75 + annual leave taken 228 + bonus 100: overtime, the leave cash
    // out and the expense allowances are not qualifying earnings. The 50 sacrificed to super
    // stays in, because it came out of qualifying earnings.
    expect(ytd.qualifyingEarningsCents).toBe(100_300);
  });

  it('counts a payslip without pay lines as salary and wages, and says so', () => {
    const ytd = addPayslip(emptyYtd(), {
      lines: [],
      gross: '3000.00',
      taxWithheld: '600.00',
      superAmount: '360.00',
    });
    expect(ytd.grossCents).toBe(300_000);
    expect(ytd.unitemisedPayslips).toBe(1);
    expect(ytd.qualifyingEarningsCents).toBe(0);
    expect(totalPaidCents(ytd)).toBe(300_000);
  });

  it('adds business totals from people', () => {
    const one = addPayslip(emptyYtd(), payslip);
    const total = mergeYtd(mergeYtd(emptyYtd(), one), addPayslip(emptyYtd(), payslip));
    expect(total).toEqual(addPayslip(addPayslip(emptyYtd(), payslip), payslip));
  });

  it('adds payslips up through the year and accounts for every dollar paid', () => {
    const ytd = addPayslip(addPayslip(emptyYtd(), payslip), payslip);
    expect(ytd.grossCents).toBe(135_000);
    // 675 + 90 + 228 + 100 + 100 + 10 + 15, twice.
    expect(totalPaidCents(ytd)).toBe(2 * 121_800);
  });
});

describe('exact cents', () => {
  it('reads amounts without floating point', () => {
    expect(toCents('1234.5')).toBe(123_450);
    expect(toCents('0.07')).toBe(7);
    expect(toCents('-0.50')).toBe(-50);
    expect(toCents('19')).toBe(1_900);
  });
});

describe('dates', () => {
  it('finds the financial year and the finalisation due date', () => {
    expect(financialYearOf('2026-11-25')).toEqual({
      start: '2026-07-01',
      end: '2027-06-30',
      label: '2026–27',
    });
    expect(financialYearOf('2027-06-30').label).toBe('2026–27');
    expect(finalisationDue('2027-06-30')).toBe('2027-07-14');
    expect(finalisationDue('2027-06-30', true)).toBe('2027-09-30');
  });
});
