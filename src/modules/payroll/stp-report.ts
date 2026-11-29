/**
 * What Single Touch Payroll Phase 2 reports for each person: year-to-date amounts from released
 * payslips, broken down the way the ATO asks (ADR-099). Pure: tested on its own
 * (tests/unit/stp-report.test.ts). Amounts are integer cents.
 *
 * - Gross is salary and wages before salary sacrifice (Phase 2; W1 on the BAS stays after it),
 *   less everything reported on its own line: overtime, bonuses and commissions, directors' fees,
 *   paid leave by type and allowances by type.
 * - Salary sacrifice is reported by type (S super, O other); RESC includes what was sacrificed to
 *   super. Super entitlements are qualifying earnings (Q) and the Super Guarantee liability (L).
 * - Deductions are reported by type (F, W, G, D); one STP does not cover is left out.
 * Nothing here is sent anywhere: lodging waits for the owner's choice of gateway.
 */
import { lineRole, type PayslipLine } from './lines';
import { suggestAllowanceType, type AllowanceType, type PaidLeaveType } from './stp';

export type StpYtd = {
  grossCents: number;
  overtimeCents: number;
  bonusesCents: number;
  directorsFeesCents: number;
  paidLeaveCents: Partial<Record<PaidLeaveType, number>>;
  allowanceCents: Partial<Record<AllowanceType, number>>;
  salarySacrificeCents: { S: number; O: number };
  deductionCents: Partial<Record<'F' | 'W' | 'G' | 'D', number>>;
  paygWithheldCents: number;
  /**
   * Qualifying earnings (super entitlement Q, from 1 July 2026): the earnings marked superable,
   * counted before salary sacrifice, so salary sacrificed to super stays in.
   */
  qualifyingEarningsCents: number;
  superGuaranteeCents: number;
  rescCents: number;
  /**
   * Payslips with no pay lines (made before payslips were itemised): their whole gross is
   * counted as salary and wages, and left out of qualifying earnings until someone checks them.
   */
  unitemisedPayslips: number;
};

export const emptyYtd = (): StpYtd => ({
  grossCents: 0,
  overtimeCents: 0,
  bonusesCents: 0,
  directorsFeesCents: 0,
  paidLeaveCents: {},
  allowanceCents: {},
  salarySacrificeCents: { S: 0, O: 0 },
  deductionCents: {},
  paygWithheldCents: 0,
  qualifyingEarningsCents: 0,
  superGuaranteeCents: 0,
  rescCents: 0,
  unitemisedPayslips: 0,
});

/** Exact cents from a numeric(14,2) string. */
export const toCents = (amount: string): number => {
  const negative = amount.trim().startsWith('-');
  const [whole = '0', fraction = ''] = amount.trim().replace('-', '').split('.');
  const value = Number(whole) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2));
  return negative ? -value : value;
};

const add = <K extends string>(record: Partial<Record<K, number>>, key: K, value: number) => {
  record[key] = (record[key] ?? 0) + value;
};

export type StpPayslip = {
  lines: PayslipLine[];
  gross: string;
  taxWithheld: string;
  superAmount: string;
};

/** Adds one released payslip to a person's year to date. */
export function addPayslip(ytd: StpYtd, payslip: StpPayslip): StpYtd {
  if (payslip.lines.length === 0) {
    ytd.grossCents += toCents(payslip.gross);
    ytd.unitemisedPayslips += 1;
  }
  for (const line of payslip.lines) {
    const amount = toCents(line.amount);
    const role = lineRole(line.kind);
    if (role === 'salary_sacrifice') {
      if (line.stpCode === 'S') {
        ytd.salarySacrificeCents.S += amount;
        // Salary sacrificed to super is a reportable employer super contribution.
        ytd.rescCents += amount;
      } else {
        ytd.salarySacrificeCents.O += amount;
      }
      continue;
    }
    if (role === 'deduction') {
      if (
        line.stpCode === 'F' ||
        line.stpCode === 'W' ||
        line.stpCode === 'G' ||
        line.stpCode === 'D'
      ) {
        add(ytd.deductionCents, line.stpCode, amount);
      }
      continue;
    }
    if (line.superable) ytd.qualifyingEarningsCents += amount;
    switch (line.kind) {
      case 'overtime':
        ytd.overtimeCents += amount;
        break;
      case 'bonus':
        ytd.bonusesCents += amount;
        break;
      case 'directors_fees':
        ytd.directorsFeesCents += amount;
        break;
      case 'leave':
        add(ytd.paidLeaveCents, (line.stpCode as PaidLeaveType | undefined) ?? 'O', amount);
        break;
      case 'allowance':
        add(
          ytd.allowanceCents,
          (line.stpCode as AllowanceType | undefined) ?? suggestAllowanceType(line.title),
          amount,
        );
        break;
      default:
        // Ordinary hours, penalty rates and loadings, minimum engagement top-ups, other pay.
        ytd.grossCents += amount;
    }
  }
  ytd.paygWithheldCents += toCents(payslip.taxWithheld);
  ytd.superGuaranteeCents += toCents(payslip.superAmount);
  return ytd;
}

/** Adds one year to date into another: a business's totals from its people's. */
export function mergeYtd(into: StpYtd, from: StpYtd): StpYtd {
  const merge = (a: Partial<Record<string, number>>, b: Partial<Record<string, number>>) => {
    for (const [key, value] of Object.entries(b)) a[key] = (a[key] ?? 0) + (value ?? 0);
  };
  into.grossCents += from.grossCents;
  into.overtimeCents += from.overtimeCents;
  into.bonusesCents += from.bonusesCents;
  into.directorsFeesCents += from.directorsFeesCents;
  merge(into.paidLeaveCents, from.paidLeaveCents);
  merge(into.allowanceCents, from.allowanceCents);
  into.salarySacrificeCents.S += from.salarySacrificeCents.S;
  into.salarySacrificeCents.O += from.salarySacrificeCents.O;
  merge(into.deductionCents, from.deductionCents);
  into.paygWithheldCents += from.paygWithheldCents;
  into.qualifyingEarningsCents += from.qualifyingEarningsCents;
  into.superGuaranteeCents += from.superGuaranteeCents;
  into.rescCents += from.rescCents;
  into.unitemisedPayslips += from.unitemisedPayslips;
  return into;
}

/** Everything paid, as the payslips' gross: the check that nothing was lost in the breakdown. */
export function totalPaidCents(ytd: StpYtd): number {
  const sum = (record: Partial<Record<string, number>>) =>
    Object.values(record).reduce<number>((total, value) => total + (value ?? 0), 0);
  return (
    ytd.grossCents +
    ytd.overtimeCents +
    ytd.bonusesCents +
    ytd.directorsFeesCents +
    sum(ytd.paidLeaveCents) +
    sum(ytd.allowanceCents)
  );
}

/** The first day of the Australian financial year a date is in. */
export function financialYearOf(date: string): { start: string; end: string; label: string } {
  const [year = 0, month = 1] = date.split('-').map(Number);
  const startYear = month >= 7 ? year : year - 1;
  return {
    start: `${startYear}-07-01`,
    end: `${startYear + 1}-06-30`,
    label: `${startYear}–${String((startYear + 1) % 100).padStart(2, '0')}`,
  };
}

/**
 * The finalisation declaration is due by 14 July after the financial year (30 September for
 * closely held payees). A weekend does not move it in the ATO's guidance, so it is shown as is.
 */
export function finalisationDue(yearEnd: string, closelyHeld = false): string {
  const year = Number(yearEnd.slice(0, 4));
  return closelyHeld ? `${year}-09-30` : `${year}-07-14`;
}
