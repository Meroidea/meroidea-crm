import 'server-only';

import { sql } from 'drizzle-orm';

import { zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { audit } from '@/server/audit';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';

import {
  LONG_SERVICE_RULES,
  formatUnits,
  leaveMovements,
  leaveValueCents,
  parseHours,
  yearsOfService,
  type LeaveState,
} from './leave';
import type { PayslipLine } from './lines';
import type { AdjustLeaveInput, LeaveSettingsInput } from './schemas';

/**
 * Leave balances and the leave liability (ADR-098). Accruals and leave taken are recorded when
 * payslips are released, in the same transaction; opening balances and corrections are typed with
 * a reason. Nothing is ever edited.
 */

export type LeaveSettingsView = {
  saved: boolean;
  annualLeaveWeeks: number;
  longServiceState: LeaveState | null;
  leaveLoadingPercent: string;
};

async function readSettings(tx: Tx, ctx: TenantContext): Promise<LeaveSettingsView> {
  const [row] = (await tx.execute(sql`
    select annual_leave_weeks as "annualLeaveWeeks", long_service_state as "longServiceState",
           leave_loading_percent::text as "leaveLoadingPercent"
    from leave_settings where tenant_id = ${ctx.tenantId}`)) as unknown as Omit<
    LeaveSettingsView,
    'saved'
  >[];
  return row
    ? { ...row, saved: true }
    : { saved: false, annualLeaveWeeks: 4, longServiceState: null, leaveLoadingPercent: '0.00' };
}

export async function getLeaveSettings(ctx: TenantContext): Promise<LeaveSettingsView> {
  requirePermission(ctx, 'payroll.manage');
  return withRls(ctx, (tx) => readSettings(tx, ctx));
}

export async function saveLeaveSettings(
  ctx: TenantContext,
  input: LeaveSettingsInput,
): Promise<void> {
  requirePermission(ctx, 'payroll.manage');
  await withRls(ctx, async (tx) => {
    await tx.execute(sql`
      insert into leave_settings
        (tenant_id, annual_leave_weeks, long_service_state, leave_loading_percent, created_by, updated_by)
      values (${ctx.tenantId}, ${input.annualLeaveWeeks}, ${input.longServiceState},
              ${input.leaveLoadingPercent}::numeric, ${ctx.userId}, ${ctx.userId})
      on conflict (tenant_id) do update set
        annual_leave_weeks = excluded.annual_leave_weeks,
        long_service_state = excluded.long_service_state,
        leave_loading_percent = excluded.leave_loading_percent,
        updated_by = excluded.updated_by`);
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'leave_settings',
      entityId: null,
      context: { ...input },
    });
  });
}

/**
 * What released payslips do to leave balances: accruals on their ordinary hours and the leave
 * their leave lines take or pay out. Called inside the release, so a payslip and its leave are
 * saved together; running it twice changes nothing.
 */
export async function recordLeaveForPayslips(
  tx: Tx,
  ctx: TenantContext,
  payslipIds: string[],
): Promise<number> {
  if (payslipIds.length === 0) return 0;
  const settings = await readSettings(tx, ctx);
  const slips = (await tx.execute(sql`
    select p.id, p.employee_id as "employeeId", p.payment_date::text as "paymentDate",
           p.employment_type as "employmentType", p.lines,
           e.annual_leave_weeks as "annualLeaveWeeks", e.long_service_state as "longServiceState"
    from payslips p
    join employees e on e.tenant_id = p.tenant_id and e.id = p.employee_id
    where p.tenant_id = ${ctx.tenantId} and p.status = 'released'
      and p.id in (${sql.join(
        payslipIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`)) as unknown as {
    id: string;
    employeeId: string;
    paymentDate: string;
    employmentType: string | null;
    lines: PayslipLine[];
    annualLeaveWeeks: number | null;
    longServiceState: LeaveState | null;
  }[];
  let recorded = 0;
  for (const slip of slips) {
    const movements = leaveMovements({
      lines: slip.lines,
      employmentType: slip.employmentType,
      settings: {
        annualLeaveWeeks: slip.annualLeaveWeeks ?? settings.annualLeaveWeeks,
        longServiceState: slip.longServiceState ?? settings.longServiceState,
      },
    });
    // One row per payslip, kind and reason: leave taken twice on one payslip is added together.
    const merged = new Map<string, { leaveKind: string; reason: string; units: number }>();
    for (const movement of movements) {
      const key = `${movement.leaveKind}|${movement.reason}`;
      const existing = merged.get(key);
      if (existing) existing.units += movement.units;
      else merged.set(key, { ...movement });
    }
    for (const movement of merged.values()) {
      const inserted = (await tx.execute(sql`
        insert into leave_transactions
          (tenant_id, employee_id, leave_kind, units, reason, payslip_id, effective_date, created_by)
        values (${ctx.tenantId}, ${slip.employeeId}, ${movement.leaveKind}, ${movement.units},
                ${movement.reason}, ${slip.id}, ${slip.paymentDate}::date, ${ctx.userId})
        on conflict (tenant_id, payslip_id, leave_kind, reason) where payslip_id is not null
        do nothing
        returning id`)) as unknown as { id: string }[];
      recorded += inserted.length;
    }
  }
  return recorded;
}

/** An opening balance or a correction, typed with the reason for it. */
export async function adjustLeave(ctx: TenantContext, input: AdjustLeaveInput): Promise<void> {
  requirePermission(ctx, 'payroll.manage');
  const units = parseHours(input.hours);
  if (units === null || units === 0) {
    throw new AppError('VALIDATION', 'Enter the hours, like 7.6 or -3.8.', {
      hours: ['Enter the hours'],
    });
  }
  await withRls(ctx, async (tx) => {
    const [employee] = (await tx.execute(sql`
      select id from employees
      where tenant_id = ${ctx.tenantId} and id = ${input.employeeId} and deleted_at is null`)) as unknown as {
      id: string;
    }[];
    if (!employee) throw new AppError('NOT_FOUND', 'That person was not found.');
    await tx.execute(sql`
      insert into leave_transactions
        (tenant_id, employee_id, leave_kind, units, reason, effective_date, note, created_by)
      values (${ctx.tenantId}, ${input.employeeId}, ${input.leaveKind}, ${units}, ${input.reason},
              ${input.effectiveDate}::date, ${input.note}, ${ctx.userId})`);
    // The kind and hours, not the note: a reason can name a person's circumstances.
    await audit(tx, ctx, {
      action: 'create',
      entityType: 'leave_transaction',
      entityId: input.employeeId,
      context: { leaveKind: input.leaveKind, reason: input.reason, hours: formatUnits(units) },
    });
  });
}

export type LeaveLiabilityRow = {
  employeeId: string;
  name: string;
  employmentType: string | null;
  hourlyRate: string | null;
  commencementDate: string | null;
  yearsOfService: number | null;
  longServiceState: LeaveState | null;
  /** Whether the person could take long service leave now (full), on some terminations (pro rata), or not yet. */
  longServiceStatus: 'entitled' | 'pro_rata' | 'not_yet' | null;
  balances: Record<'annual' | 'personal' | 'long_service', string>;
  values: { annual: string; longService: string };
};

export type LeaveLiability = {
  asAt: string;
  settings: LeaveSettingsView;
  rows: LeaveLiabilityRow[];
  totals: { annual: string; longService: string };
  /** People with leave but no hourly rate to value it at. */
  unvalued: number;
};

const cents = (amount: string | null): number | null => {
  if (!amount) return null;
  const [whole = '0', fraction = ''] = amount.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2));
};
const money = (value: number) =>
  `${Math.trunc(value / 100)}.${String(value % 100).padStart(2, '0')}`;

/**
 * Every person's leave balances on a day and what they would cost to pay out at their current
 * ordinary rate: annual leave with loading where it applies (personal leave is not paid out, so
 * it is not a liability in the same way), long service leave by years of service under the
 * state's Act.
 */
export async function leaveLiability(ctx: TenantContext, asAt?: string): Promise<LeaveLiability> {
  requirePermission(ctx, 'payroll.manage');
  const day = asAt ?? zonedToday(ctx.tenant.timezone);
  return withRls(ctx, async (tx) => {
    const settings = await readSettings(tx, ctx);
    const rows = (await tx.execute(sql`
      select e.id as "employeeId", e.first_name || ' ' || e.last_name as name,
             e.long_service_state as "longServiceState",
             c.employment_type::text as "employmentType", c.pay_basis::text as "payBasis",
             (case when c.pay_basis = 'hourly' and c.below_minimum_reason is null
                then greatest(c.pay_rate, r.minimum) else c.pay_rate end)::text as "payRate", c.hours_per_week::text as "hoursPerWeek",
             (select min(c2.start_date)::text from employment_contracts c2
              where c2.tenant_id = e.tenant_id and c2.employee_id = e.id and c2.status = 'accepted'
                and c2.deleted_at is null) as "commencementDate",
             coalesce(sum(t.units) filter (where t.leave_kind = 'annual'), 0)::int as annual,
             coalesce(sum(t.units) filter (where t.leave_kind = 'personal'), 0)::int as personal,
             coalesce(sum(t.units) filter (where t.leave_kind = 'long_service'), 0)::int as "longService"
      from employees e
      left join lateral (
        select c.* from employment_contracts c
        where c.tenant_id = e.tenant_id and c.employee_id = e.id and c.status = 'accepted'
          and c.deleted_at is null and c.start_date <= ${day}::date
        order by c.start_date desc, c.accepted_at desc limit 1
      ) c on true
      -- The award's minimum that day, where it has passed the agreed rate (ADR-140).
      left join lateral (
        select (a.schedule->>'minimumHourly')::numeric as minimum from employee_award_rates a
        where a.tenant_id = e.tenant_id and a.contract_id = c.id and a.effective_from <= ${day}::date
        order by a.effective_from desc, a.created_at desc limit 1
      ) r on true
      left join leave_transactions t
        on t.tenant_id = e.tenant_id and t.employee_id = e.id and t.effective_date <= ${day}::date
      where e.tenant_id = ${ctx.tenantId} and e.deleted_at is null and e.status <> 'pending'
      group by e.id, c.employment_type, c.pay_basis, c.pay_rate, c.hours_per_week,
        c.below_minimum_reason, r.minimum
      having coalesce(sum(t.units), 0) <> 0 or e.status = 'active'
      order by e.last_name, e.first_name
      limit 2000`)) as unknown as {
      employeeId: string;
      name: string;
      longServiceState: LeaveState | null;
      employmentType: string | null;
      payBasis: string | null;
      payRate: string | null;
      hoursPerWeek: string | null;
      commencementDate: string | null;
      annual: number;
      personal: number;
      longService: number;
    }[];
    const loading = Number(settings.leaveLoadingPercent);
    let annualTotal = 0;
    let longTotal = 0;
    let unvalued = 0;
    const result: LeaveLiabilityRow[] = rows.map((row) => {
      // A salary's hourly rate is the year's pay over 52 weeks of the contract's hours.
      let rateCents = row.payBasis === 'hourly' ? cents(row.payRate) : null;
      if (
        row.payBasis === 'annual' &&
        row.payRate &&
        row.hoursPerWeek &&
        Number(row.hoursPerWeek) > 0
      ) {
        const annualCents = cents(row.payRate) ?? 0;
        const hundredthsOfHours = Math.round(Number(row.hoursPerWeek) * 100);
        rateCents = Math.round((annualCents * 100) / (52 * hundredthsOfHours));
      }
      const state = row.longServiceState ?? settings.longServiceState;
      const years = row.commencementDate ? yearsOfService(row.commencementDate, day) : null;
      const rule = state ? LONG_SERVICE_RULES[state] : null;
      const longServiceStatus =
        rule && years !== null
          ? years >= rule.fullAfterYears
            ? 'entitled'
            : years >= rule.proRataAfterYears
              ? 'pro_rata'
              : 'not_yet'
          : null;
      const annualValue = rateCents === null ? 0 : leaveValueCents(row.annual, rateCents, loading);
      const longValue = rateCents === null ? 0 : leaveValueCents(row.longService, rateCents);
      if (rateCents === null && (row.annual > 0 || row.longService > 0)) unvalued += 1;
      annualTotal += annualValue;
      longTotal += longValue;
      return {
        employeeId: row.employeeId,
        name: row.name,
        employmentType: row.employmentType,
        hourlyRate: rateCents === null ? null : money(rateCents),
        commencementDate: row.commencementDate,
        yearsOfService: years,
        longServiceState: state,
        longServiceStatus,
        balances: {
          annual: formatUnits(row.annual),
          personal: formatUnits(row.personal),
          long_service: formatUnits(row.longService),
        },
        values: { annual: money(annualValue), longService: money(longValue) },
      };
    });
    return {
      asAt: day,
      settings,
      rows: result,
      totals: { annual: money(annualTotal), longService: money(longTotal) },
      unvalued,
    };
  });
}

/** A person's own leave balances, for their payslips page. */
export async function myLeaveBalances(
  ctx: TenantContext,
): Promise<Record<'annual' | 'personal' | 'long_service', string> | null> {
  return withRls(ctx, async (tx) => {
    // Through the person's own employee id: staff cannot read the employees table.
    const [row] = (await tx.execute(sql`
      select coalesce(sum(t.units) filter (where t.leave_kind = 'annual'), 0)::int as annual,
             coalesce(sum(t.units) filter (where t.leave_kind = 'personal'), 0)::int as personal,
             coalesce(sum(t.units) filter (where t.leave_kind = 'long_service'), 0)::int as "longService",
             count(t.id)::int as n
      from leave_transactions t
      where t.tenant_id = ${ctx.tenantId}
        and t.employee_id in (select app.my_employee_ids())`)) as unknown as {
      annual: number;
      personal: number;
      longService: number;
      n: number;
    }[];
    if (!row || row.n === 0) return null;
    return {
      annual: formatUnits(row.annual),
      personal: formatUnits(row.personal),
      long_service: formatUnits(row.longService),
    };
  });
}
