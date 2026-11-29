import { describe, expect, it } from 'vitest';

import type { PayslipLine } from '@/modules/payroll/lines';
import {
  formatUnits,
  leaveMovements,
  leaveValueCents,
  ordinaryMinutes,
  parseHours,
  yearsOfService,
} from '@/modules/payroll/leave';

const line = (
  kind: PayslipLine['kind'],
  minutes: number,
  extra: Partial<PayslipLine> = {},
): PayslipLine => ({
  title: kind,
  kind,
  minutes,
  units: null,
  rate: '30.00',
  multiplier: null,
  amount: '0.00',
  superable: true,
  clause: null,
  ...extra,
});

const NSW = { annualLeaveWeeks: 4, longServiceState: 'NSW' as const };

describe('ordinary hours', () => {
  it('count ordinary, penalty and leave taken, not overtime, top-ups or leave paid out', () => {
    expect(
      ordinaryMinutes([
        line('ordinary', 600),
        line('penalty', 120),
        line('overtime', 60),
        line('minimum', 30),
        line('leave', 456, { stpCode: 'O', leaveKind: 'annual' }),
        line('leave', 300, { stpCode: 'C', leaveKind: 'annual' }),
      ]),
    ).toBe(600 + 120 + 456);
  });
});

describe('accruals', () => {
  it('give a full-time week of 38 hours 2.9231 hours of annual leave and 1.4615 of personal leave', () => {
    const movements = leaveMovements({
      lines: [line('ordinary', 38 * 60)],
      employmentType: 'full_time',
      settings: NSW,
    });
    // 38/13 = 2.923076…, 38/26 = 1.461538…, 38/60 = 0.633333…
    expect(movements).toEqual([
      { leaveKind: 'annual', units: 29_231, reason: 'accrued' },
      { leaveKind: 'personal', units: 14_615, reason: 'accrued' },
      { leaveKind: 'long_service', units: 6_333, reason: 'accrued' },
    ]);
  });

  it('add up to four weeks of annual leave over a year of full-time weeks, within rounding', () => {
    let units = 0;
    for (let week = 0; week < 52; week += 1) {
      units += leaveMovements({
        lines: [line('ordinary', 38 * 60)],
        employmentType: 'full_time',
        settings: NSW,
      })[0]!.units;
    }
    // 152 hours exactly would be 1,520,000; 52 roundings move it by at most 52 units.
    expect(Math.abs(units - 1_520_000)).toBeLessThanOrEqual(52);
  });

  it('give five weeks where shift workers are entitled to them', () => {
    const [annual] = leaveMovements({
      lines: [line('ordinary', 38 * 60)],
      employmentType: 'full_time',
      settings: { annualLeaveWeeks: 5, longServiceState: null },
    });
    // 38 × 5/52 = 3.653846…
    expect(annual?.units).toBe(36_538);
  });

  it('give casuals long service leave only, and contractors nothing', () => {
    const casual = leaveMovements({
      lines: [line('ordinary', 600)],
      employmentType: 'casual',
      settings: NSW,
    });
    expect(casual.map((movement) => movement.leaveKind)).toEqual(['long_service']);
    expect(
      leaveMovements({
        lines: [line('ordinary', 600)],
        employmentType: 'contractor',
        settings: NSW,
      }),
    ).toEqual([]);
  });

  it('accrue long service leave faster where the state gives 13 weeks in 10 years', () => {
    const [, , longService] = leaveMovements({
      lines: [line('ordinary', 38 * 60)],
      employmentType: 'full_time',
      settings: { annualLeaveWeeks: 4, longServiceState: 'SA' },
    });
    // 38 × 1.3/52 = 0.95.
    expect(longService?.units).toBe(9_500);
  });

  it('take leave out of the balance it was paid from, and record paying out unused leave', () => {
    const movements = leaveMovements({
      lines: [
        line('leave', 456, { stpCode: 'O', leaveKind: 'personal' }),
        line('leave', 300, { stpCode: 'U', leaveKind: 'annual' }),
      ],
      employmentType: 'part_time',
      settings: { annualLeaveWeeks: 4, longServiceState: null },
    });
    expect(movements).toContainEqual({ leaveKind: 'personal', units: -76_000, reason: 'taken' });
    expect(movements).toContainEqual({ leaveKind: 'annual', units: -50_000, reason: 'paid_out' });
  });
});

describe('the leave liability', () => {
  it('values hours at the ordinary rate, with leave loading where it applies', () => {
    // 76 hours at $30.00 = $2,280; with 17.5% loading $2,679.
    expect(leaveValueCents(760_000, 3_000)).toBe(228_000);
    expect(leaveValueCents(760_000, 3_000, 17.5)).toBe(267_900);
    expect(leaveValueCents(-10, 3_000)).toBe(0);
  });

  it('reads and writes hours exactly', () => {
    expect(parseHours('7.6')).toBe(76_000);
    expect(parseHours('-2.25')).toBe(-22_500);
    expect(parseHours('1.23456')).toBeNull();
    expect(formatUnits(29_231)).toBe('2.9231');
    expect(formatUnits(-22_500)).toBe('-2.2500');
  });

  it('counts whole years of service', () => {
    expect(yearsOfService('2016-07-01', '2026-06-30')).toBe(9);
    expect(yearsOfService('2016-07-01', '2026-07-01')).toBe(10);
  });
});
