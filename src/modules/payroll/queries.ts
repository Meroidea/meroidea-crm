import 'server-only';

import { and, asc, desc, eq, gte, isNull, lt, lte, or, sql } from 'drizzle-orm';

import { payslips, rosterShifts, rosters, users } from '@/db/schema';
import { addDaysToDate } from '@/lib/dates';
import { rosterRulesForPay } from '@/modules/roster/queries';
import { centsToAmount } from '@/modules/roster/rules';
import { hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import { unlistedHolidays } from './payday-super';
import { financialYearStart } from './types';
import type { PayRunRoster, PayslipDetail, PayslipRow, PayslipShift } from './types';

const columns = {
  id: payslips.id,
  status: payslips.status,
  employeeId: payslips.employeeId,
  employeeName: payslips.employeeName,
  periodStart: payslips.periodStart,
  periodEnd: payslips.periodEnd,
  paymentDate: payslips.paymentDate,
  minutes: payslips.minutes,
  hourlyRate: payslips.hourlyRate,
  gross: payslips.gross,
  taxWithheld: payslips.taxWithheld,
  net: payslips.net,
  superAmount: payslips.superAmount,
  currency: payslips.currency,
  taxNote: payslips.taxNote,
  reviewNotes: payslips.reviewNotes,
};

export const PAY_RUN_PAGE_SIZE = 30;

const payRunColumns = {
  id: rosters.id,
  startsOn: rosters.startsOn,
  endsOn: rosters.endsOn,
  status: rosters.status,
  authorisedAt: rosters.authorisedAt,
  payslips: sql<number>`(select count(*)::int from payslips p
    where p.tenant_id = rosters.tenant_id and p.roster_id = rosters.id)`,
  released: sql<number>`(select count(*)::int from payslips p
    where p.tenant_id = rosters.tenant_id and p.roster_id = rosters.id and p.status = 'released')`,
};

const livePublished = (ctx: TenantContext) =>
  and(
    eq(rosters.tenantId, ctx.tenantId),
    isNull(rosters.deletedAt),
    eq(rosters.status, 'published'),
  );

/**
 * Published rosters, newest first, with where each is up to in pay; a page at a time, so an old
 * pay run with payslips still to release is never out of reach. Rosters never overlap, so the
 * start date alone marks the place.
 */
export async function listPayRuns(
  ctx: TenantContext,
  options: { before?: string } = {},
): Promise<{ items: PayRunRoster[]; nextBefore: string | null }> {
  requirePermission(ctx, 'payroll.manage');
  const rows = await withRls(ctx, (tx) =>
    tx
      .select(payRunColumns)
      .from(rosters)
      .where(
        and(livePublished(ctx), options.before ? lt(rosters.startsOn, options.before) : undefined),
      )
      .orderBy(desc(rosters.startsOn))
      .limit(PAY_RUN_PAGE_SIZE + 1),
  );
  const items = rows.slice(0, PAY_RUN_PAGE_SIZE);
  return {
    items,
    nextBefore: rows.length > PAY_RUN_PAGE_SIZE ? (items.at(-1)?.startsOn ?? null) : null,
  };
}

export async function getPayRun(
  ctx: TenantContext,
  rosterId: string,
): Promise<PayRunRoster | null> {
  requirePermission(ctx, 'payroll.manage');
  const [row] = await withRls(ctx, (tx) =>
    tx
      .select(payRunColumns)
      .from(rosters)
      .where(and(livePublished(ctx), eq(rosters.id, rosterId)))
      .limit(1),
  );
  return row ?? null;
}

/** National public holidays worked in a pay run's period but missing from the business's list. */
export async function listUnlistedHolidays(
  ctx: TenantContext,
  run: { id: string; startsOn: string; endsOn: string },
): Promise<string[]> {
  requirePermission(ctx, 'payroll.manage');
  const { holidays } = await rosterRulesForPay(ctx);
  const dates: string[] = [];
  for (let day = run.startsOn; day <= run.endsOn; day = addDaysToDate(day, 1)) dates.push(day);
  return unlistedHolidays(dates, new Set(holidays.map((holiday) => holiday.day)));
}

export async function listPayslipsForRoster(
  ctx: TenantContext,
  rosterId: string,
): Promise<PayslipRow[]> {
  requirePermission(ctx, 'payroll.manage');
  return withRls(ctx, (tx) =>
    tx
      .select(columns)
      .from(payslips)
      .where(and(eq(payslips.tenantId, ctx.tenantId), eq(payslips.rosterId, rosterId)))
      .orderBy(asc(payslips.employeeName)),
  );
}

/** The signed-in person's own payslips that have been released to them. */
export async function listMyPayslips(ctx: TenantContext): Promise<PayslipRow[]> {
  return withRls(ctx, (tx) =>
    tx
      .select(columns)
      .from(payslips)
      .where(
        and(
          eq(payslips.tenantId, ctx.tenantId),
          eq(payslips.userId, ctx.userId),
          eq(payslips.status, 'released'),
        ),
      )
      .orderBy(desc(payslips.periodStart)),
  );
}

/**
 * One payslip, for whoever runs payroll or the person it belongs to once released. Anyone else
 * gets nothing, the same as if it did not exist; the database applies the same rule.
 */
export async function getPayslip(ctx: TenantContext, id: string): Promise<PayslipDetail | null> {
  const [row] = await withRls(ctx, (tx) =>
    tx
      .select({
        ...columns,
        userId: payslips.userId,
        employeeNumber: payslips.employeeNumber,
        employerDetails: payslips.employerDetails,
        positionTitle: payslips.positionTitle,
        superRate: payslips.superRate,
        superFundName: payslips.superFundName,
        shifts: payslips.shifts,
        number: payslips.number,
        employer: payslips.employer,
        employmentType: payslips.employmentType,
        classification: payslips.classification,
        lines: payslips.lines,
        salarySacrificeSuper: payslips.salarySacrificeSuper,
        salarySacrificeOther: payslips.salarySacrificeOther,
        postTaxDeductions: payslips.postTaxDeductions,
      })
      .from(payslips)
      .where(and(eq(payslips.tenantId, ctx.tenantId), eq(payslips.id, id)))
      .limit(1),
  );
  if (!row) return null;
  const mine = row.userId === ctx.userId && row.status === 'released';
  if (!mine && !hasPermission(ctx, 'payroll.manage')) return null;

  // Year to date: this payslip and the released ones before it in the same financial year. A
  // draft belonging to another pay run has not been paid, so it is not counted.
  const from = financialYearStart(row.paymentDate, ctx.tenant.country);
  const sofar = await withRls(ctx, (tx) =>
    tx
      .select({
        gross: payslips.gross,
        taxWithheld: payslips.taxWithheld,
        net: payslips.net,
        superAmount: payslips.superAmount,
        lines: payslips.lines,
      })
      .from(payslips)
      .where(
        and(
          eq(payslips.tenantId, ctx.tenantId),
          eq(payslips.employeeId, row.employeeId),
          gte(payslips.paymentDate, from),
          lte(payslips.paymentDate, row.paymentDate),
          or(eq(payslips.status, 'released'), eq(payslips.id, row.id)),
        ),
      ),
  );
  // Summed in whole cents, never as floating-point dollars.
  const cents = (amount: string) => Math.round(Number(amount) * 100);
  const total = (pick: (slip: (typeof sofar)[number]) => string) =>
    centsToAmount(sofar.reduce((sum, slip) => sum + cents(pick(slip)), 0));
  const byLine: Record<string, number> = {};
  for (const slip of sofar) {
    for (const line of slip.lines)
      byLine[line.title] = (byLine[line.title] ?? 0) + cents(line.amount);
  }

  return {
    mine,
    number: row.number,
    employer: row.employer,
    employmentType: row.employmentType,
    classification: row.classification,
    lines: row.lines,
    salarySacrificeSuper: row.salarySacrificeSuper,
    salarySacrificeOther: row.salarySacrificeOther,
    postTaxDeductions: row.postTaxDeductions,
    yearToDate: {
      from,
      gross: total((slip) => slip.gross),
      taxWithheld: total((slip) => slip.taxWithheld),
      net: total((slip) => slip.net),
      superAmount: total((slip) => slip.superAmount),
      byLine: Object.fromEntries(
        Object.entries(byLine).map(([title, value]) => [title, centsToAmount(value)]),
      ),
    },
    id: row.id,
    status: row.status,
    employeeId: row.employeeId,
    employeeName: row.employeeName,
    employeeNumber: row.employeeNumber,
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    paymentDate: row.paymentDate,
    minutes: row.minutes,
    hourlyRate: row.hourlyRate,
    gross: row.gross,
    taxWithheld: row.taxWithheld,
    net: row.net,
    superAmount: row.superAmount,
    taxNote: row.taxNote,
    reviewNotes: row.reviewNotes,
    currency: row.currency,
    employerDetails: row.employerDetails,
    positionTitle: row.positionTitle,
    superRate: row.superRate,
    superFundName: row.superFundName,
    shifts: row.shifts as PayslipShift[],
  };
}

/** Employer details printed on the most recent payslips, to prefill the next pay run. */
export async function getLastEmployerDetails(ctx: TenantContext): Promise<string | null> {
  requirePermission(ctx, 'payroll.manage');
  const [last] = await withRls(ctx, (tx) =>
    tx
      .select({ employerDetails: payslips.employerDetails })
      .from(payslips)
      .where(eq(payslips.tenantId, ctx.tenantId))
      .orderBy(desc(payslips.createdAt))
      .limit(1),
  );
  return last?.employerDetails ?? null;
}

/** The super rate on the business's latest payslip, to start the next pay run from. */
export async function getLastSuperRate(ctx: TenantContext): Promise<string | null> {
  requirePermission(ctx, 'payroll.manage');
  const [last] = await withRls(ctx, (tx) =>
    tx
      .select({ superRate: payslips.superRate })
      .from(payslips)
      .where(eq(payslips.tenantId, ctx.tenantId))
      .orderBy(desc(payslips.createdAt))
      .limit(1),
  );
  return last?.superRate ? String(Number(last.superRate)) : null;
}

/**
 * People with shifts on an authorised roster who have no payslip from it: they were not linked
 * to an employee record, had no accepted contract, or are paid a salary.
 */
export async function listUnpaidPeople(ctx: TenantContext, rosterId: string): Promise<string[]> {
  requirePermission(ctx, 'payroll.manage');
  const rows = await withRls(ctx, (tx) =>
    tx
      .selectDistinct({ fullName: users.fullName })
      .from(rosterShifts)
      .innerJoin(users, eq(users.id, rosterShifts.userId))
      .where(
        and(
          eq(rosterShifts.tenantId, ctx.tenantId),
          eq(rosterShifts.rosterId, rosterId),
          isNull(rosterShifts.deletedAt),
          sql`not exists (select 1 from payslips p
            where p.tenant_id = ${ctx.tenantId} and p.roster_id = ${rosterId}
              and p.user_id = roster_shifts.user_id)`,
        ),
      )
      .orderBy(asc(users.fullName)),
  );
  return rows.map((row) => row.fullName);
}
