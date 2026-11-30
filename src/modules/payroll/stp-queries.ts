import 'server-only';

import { sql } from 'drizzle-orm';

import { listEmployeeStpStatus } from '@/modules/hiring/staff-queries';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import type { PayslipLine } from './lines';
import { isValidAbn, type StpPayeeStatus } from './stp';
import {
  addPayslip,
  emptyYtd,
  finalisationDue,
  financialYearOf,
  mergeYtd,
  toCents,
  totalPaidCents,
  type StpYtd,
} from './stp-report';

export type StpPayee = {
  employeeId: string;
  name: string;
  payslips: number;
  firstPaid: string;
  lastPaid: string;
  ytd: StpYtd;
  /** The payslips' own gross, before salary sacrifice: the breakdown must add back to it. */
  payslipGrossCents: number;
  /** Null when the person looking may not read staff records. */
  status: StpPayeeStatus | null;
};

export type StpPayEvent = {
  paymentDate: string;
  payees: number;
  grossCents: number;
  salarySacrificeCents: number;
  paygWithheldCents: number;
  superGuaranteeCents: number;
};

export type StpYearReport = {
  year: { start: string; end: string; label: string };
  finalisationDue: string;
  payer: { name: string; abn: string | null; abnValid: boolean };
  payees: StpPayee[];
  events: StpPayEvent[];
  totals: StpYtd;
  /** From the payslips themselves: everything paid before salary sacrifice, and the sacrifice. */
  paidCents: number;
  salarySacrificeCents: number;
  /** Payslips dated in the year that are not released: they are left out until they are. */
  unreleased: number;
  canSeeStaff: boolean;
  canSeeTax: boolean;
};

/**
 * What Single Touch Payroll Phase 2 would report for the financial year a date is in, from
 * released payslips (ADR-099). Nothing is sent: lodging waits for a gateway.
 */
export async function stpYearReport(ctx: TenantContext, date: string): Promise<StpYearReport> {
  requirePermission(ctx, 'payroll.manage');
  const year = financialYearOf(date);
  const { slips, unreleased } = await withRls(ctx, async (tx) => {
    const slips = (await tx.execute(sql`
      select employee_id as "employeeId", employee_name as "employeeName",
             payment_date::text as "paymentDate", lines, gross::text as gross,
             tax_withheld::text as "taxWithheld", super_amount::text as "superAmount",
             (salary_sacrifice_super + salary_sacrifice_other)::text as "salarySacrifice"
      from payslips
      where tenant_id = ${ctx.tenantId} and status = 'released'
        and payment_date between ${year.start}::date and ${year.end}::date
      order by payment_date, employee_name`)) as unknown as {
      employeeId: string;
      employeeName: string;
      paymentDate: string;
      lines: PayslipLine[];
      gross: string;
      taxWithheld: string;
      superAmount: string;
      salarySacrifice: string;
    }[];
    const [pending] = (await tx.execute(sql`
      select count(*)::int as n from payslips
      where tenant_id = ${ctx.tenantId} and status <> 'released'
        and payment_date between ${year.start}::date and ${year.end}::date`)) as unknown as {
      n: number;
    }[];
    return { slips, unreleased: pending?.n ?? 0 };
  });

  const payees = new Map<string, StpPayee>();
  const events = new Map<string, StpPayEvent>();
  for (const slip of slips) {
    const one = addPayslip(emptyYtd(), slip);
    const payee = payees.get(slip.employeeId) ?? {
      employeeId: slip.employeeId,
      name: slip.employeeName,
      payslips: 0,
      firstPaid: slip.paymentDate,
      lastPaid: slip.paymentDate,
      ytd: emptyYtd(),
      payslipGrossCents: 0,
      status: null,
    };
    payee.payslips += 1;
    payee.lastPaid = slip.paymentDate;
    // The latest payslip carries the name the person goes by now.
    payee.name = slip.employeeName;
    payee.payslipGrossCents += toCents(slip.gross);
    mergeYtd(payee.ytd, one);
    payees.set(slip.employeeId, payee);

    const event = events.get(slip.paymentDate) ?? {
      paymentDate: slip.paymentDate,
      payees: 0,
      grossCents: 0,
      salarySacrificeCents: 0,
      paygWithheldCents: 0,
      superGuaranteeCents: 0,
    };
    event.payees += 1;
    event.grossCents += toCents(slip.gross);
    event.salarySacrificeCents += toCents(slip.salarySacrifice);
    event.paygWithheldCents += one.paygWithheldCents;
    event.superGuaranteeCents += one.superGuaranteeCents;
    events.set(slip.paymentDate, event);
  }

  const staff = await listEmployeeStpStatus(ctx, [...payees.keys()]);
  for (const payee of payees.values()) {
    payee.status = staff?.statuses.get(payee.employeeId) ?? null;
  }
  const list = [...payees.values()].sort((a, b) => a.name.localeCompare(b.name));
  const totals = list.reduce((sum, payee) => mergeYtd(sum, payee.ytd), emptyYtd());
  const abn = ctx.tenant.businessNumber?.replace(/\s/g, '') ?? null;

  return {
    year,
    finalisationDue: finalisationDue(year.end),
    payer: {
      name: ctx.tenant.legalName ?? ctx.tenant.name,
      abn,
      abnValid: abn ? isValidAbn(abn) : false,
    },
    payees: list,
    events: [...events.values()],
    totals,
    paidCents: [...events.values()].reduce((total, event) => total + event.grossCents, 0),
    salarySacrificeCents: [...events.values()].reduce(
      (total, event) => total + event.salarySacrificeCents,
      0,
    ),
    unreleased,
    canSeeStaff: staff !== null,
    canSeeTax: staff?.canSeeTax ?? false,
  };
}

/** Whether the breakdown adds back to what the payslips paid, to the cent. */
export function reconciles(payee: Pick<StpPayee, 'ytd' | 'payslipGrossCents'>): boolean {
  return totalPaidCents(payee.ytd) === payee.payslipGrossCents;
}
