/**
 * Leave accruals and the leave liability (ADR-098). Pure: tested on its own
 * (tests/unit/leave.test.ts). Hours are integer ten-thousandths of an hour ("units") so nothing is
 * lost to floating point; money is integer cents.
 *
 * Rules:
 * - Annual leave (National Employment Standards, Fair Work Act s 87): 4 weeks of ordinary hours a
 *   year for full- and part-time employees, accruing progressively: 1/13 of each ordinary hour.
 *   An award can give shift workers a fifth week; the business sets the weeks.
 * - Personal/carer's leave (s 96): 10 days a year, accruing progressively: 1/26 of each ordinary
 *   hour. Casuals accrue neither.
 * - Long service leave: each state's or territory's Act, by weeks per year of service (below),
 *   accrued per ordinary hour for the liability; casuals included. Who is entitled, and when, is
 *   still decided by years of continuous service under that Act.
 * Ordinary hours are ordinary and penalty-rate hours and paid leave taken; overtime, minimum
 * engagement top-ups and leave paid out (cash outs, termination) are not.
 */
import type { PayslipLine } from './lines';

export const LEAVE_STATES = ['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'] as const;
export type LeaveState = (typeof LEAVE_STATES)[number];

/** Long service leave by state: weeks per year of service, and the years for the full and pro-rata entitlement. */
export const LONG_SERVICE_RULES: Record<
  LeaveState,
  {
    act: string;
    weeksPerYear: string;
    /** Exactly, per ordinary hour: 8⅔ weeks in 10 years is 1/60; 13 weeks in 10 years is 1/40. */
    perHour: readonly [number, number];
    fullAfterYears: number;
    proRataAfterYears: number;
  }
> = {
  NSW: {
    act: 'Long Service Leave Act 1955 (NSW)',
    weeksPerYear: '0.8667',
    perHour: [1, 60],
    fullAfterYears: 10,
    proRataAfterYears: 5,
  },
  VIC: {
    act: 'Long Service Leave Act 2018 (Vic)',
    weeksPerYear: '0.8667',
    perHour: [1, 60],
    fullAfterYears: 7,
    proRataAfterYears: 7,
  },
  QLD: {
    act: 'Industrial Relations Act 2016 (Qld)',
    weeksPerYear: '0.8667',
    perHour: [1, 60],
    fullAfterYears: 10,
    proRataAfterYears: 7,
  },
  WA: {
    act: 'Long Service Leave Act 1958 (WA)',
    weeksPerYear: '0.8667',
    perHour: [1, 60],
    fullAfterYears: 10,
    proRataAfterYears: 7,
  },
  SA: {
    act: 'Long Service Leave Act 1987 (SA)',
    weeksPerYear: '1.3',
    perHour: [1, 40],
    fullAfterYears: 10,
    proRataAfterYears: 7,
  },
  TAS: {
    act: 'Long Service Leave Act 1976 (Tas)',
    weeksPerYear: '0.8667',
    perHour: [1, 60],
    fullAfterYears: 10,
    proRataAfterYears: 7,
  },
  ACT: {
    act: 'Long Service Leave Act 1976 (ACT)',
    weeksPerYear: '0.8667',
    perHour: [1, 60],
    fullAfterYears: 7,
    proRataAfterYears: 5,
  },
  NT: {
    act: 'Long Service Leave Act 1981 (NT)',
    weeksPerYear: '1.3',
    perHour: [1, 40],
    fullAfterYears: 10,
    proRataAfterYears: 7,
  },
};

export type LeaveSettings = {
  /** Weeks of annual leave a year: 4 under the NES, 5 for shift workers where an award says so. */
  annualLeaveWeeks: number;
  /** Where the work is done, for long service leave. */
  longServiceState: LeaveState | null;
};

export type LeaveMovement = {
  leaveKind: 'annual' | 'personal' | 'long_service';
  /** Positive accrues, negative is taken or paid out. Ten-thousandths of an hour. */
  units: number;
  reason: 'accrued' | 'taken' | 'paid_out';
};

const UNITS_PER_HOUR = 10_000;

/** Minutes × fraction, as ten-thousandths of an hour, rounded half up. */
function accrue(minutes: number, numerator: number, denominator: number): number {
  // units = minutes / 60 × numerator / denominator × 10,000
  const scaled = minutes * numerator * UNITS_PER_HOUR;
  const divisor = 60 * denominator;
  return Math.floor((scaled * 2 + divisor) / (divisor * 2));
}

/** Ordinary hours on a payslip: what leave accrues on. */
export function ordinaryMinutes(lines: PayslipLine[]): number {
  return lines.reduce((total, line) => {
    if (line.minutes === null) return total;
    if (line.kind === 'ordinary' || line.kind === 'penalty') return total + line.minutes;
    // Leave taken is service; leave paid out is not time.
    if (line.kind === 'leave' && line.stpCode !== 'C' && line.stpCode !== 'U')
      return total + line.minutes;
    return total;
  }, 0);
}

/**
 * What one released payslip does to the person's leave: what they accrue on its ordinary hours,
 * and what its leave lines take or pay out.
 */
export function leaveMovements(input: {
  lines: PayslipLine[];
  employmentType: string | null;
  settings: LeaveSettings;
}): LeaveMovement[] {
  const movements: LeaveMovement[] = [];
  const minutes = ordinaryMinutes(input.lines);
  const employee = input.employmentType !== 'contractor';
  const permanent = employee && input.employmentType !== 'casual';
  if (minutes > 0 && permanent) {
    // 4 weeks in 52 is 1/13; 5 weeks is 5/52.
    movements.push({
      leaveKind: 'annual',
      units: accrue(minutes, input.settings.annualLeaveWeeks, 52),
      reason: 'accrued',
    });
    movements.push({ leaveKind: 'personal', units: accrue(minutes, 1, 26), reason: 'accrued' });
  }
  if (minutes > 0 && employee && input.settings.longServiceState) {
    const rule = LONG_SERVICE_RULES[input.settings.longServiceState];
    movements.push({
      leaveKind: 'long_service',
      units: accrue(minutes, rule.perHour[0], rule.perHour[1]),
      reason: 'accrued',
    });
  }
  for (const line of input.lines) {
    if (
      line.kind !== 'leave' ||
      !line.leaveKind ||
      line.leaveKind === 'other' ||
      line.minutes === null
    ) {
      continue;
    }
    movements.push({
      leaveKind: line.leaveKind,
      units: -Math.round((line.minutes * UNITS_PER_HOUR) / 60),
      reason: line.stpCode === 'C' || line.stpCode === 'U' ? 'paid_out' : 'taken',
    });
  }
  return movements.filter((movement) => movement.units !== 0);
}

/** Hours as text with up to four decimals: 12.3456. */
export function formatUnits(units: number): string {
  const negative = units < 0;
  const size = Math.abs(units);
  const text = `${Math.trunc(size / UNITS_PER_HOUR)}.${String(size % UNITS_PER_HOUR).padStart(4, '0')}`;
  return `${negative ? '-' : ''}${text}`;
}

/** "7.6" hours as ten-thousandths. */
export function parseHours(value: string): number | null {
  const match = /^(-?)(\d{1,5})(?:\.(\d{1,4}))?$/.exec(value.trim());
  if (!match) return null;
  const units = Number(match[2]) * UNITS_PER_HOUR + Number((match[3] ?? '').padEnd(4, '0'));
  return match[1] === '-' ? -units : units;
}

/**
 * What a balance would cost to pay today: hours × the ordinary hourly rate, plus leave loading
 * where the award or agreement gives it (17.5% under most awards; 0 where none applies). Half up
 * to the cent. AASB 119 measures annual leave expected to be taken within a year this way,
 * undiscounted; long service leave is a long-term benefit the accountant may discount and weight
 * by the chance it is taken.
 */
export function leaveValueCents(units: number, rateCents: number, loadingPercent = 0): number {
  if (units <= 0) return 0;
  const loadingHundredths = Math.round(loadingPercent * 100);
  // units/10,000 hours × rate × (10,000 + loading)/10,000
  const numerator = units * rateCents * (10_000 + loadingHundredths);
  const denominator = UNITS_PER_HOUR * 10_000;
  return Math.floor((numerator * 2 + denominator) / (denominator * 2));
}

/** Whole years of service between two dates. */
export function yearsOfService(from: string, asAt: string): number {
  const [y1 = 0, m1 = 1, d1 = 1] = from.split('-').map(Number);
  const [y2 = 0, m2 = 1, d2 = 1] = asAt.split('-').map(Number);
  let years = y2 - y1;
  if (m2 < m1 || (m2 === m1 && d2 < d1)) years -= 1;
  return Math.max(0, years);
}
