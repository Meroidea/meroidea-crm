import 'server-only';

import { sql } from 'drizzle-orm';

import { zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { centsToAmount } from '@/modules/roster/rules';
import { audit } from '@/server/audit';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import { computePayrollTaxYear } from './payroll-tax-queries';
import { rulesFor } from './payroll-tax';
import type {
  PayrollTaxPersonInput,
  PayrollTaxRegistrationInput,
  RecordPayrollTaxReturnInput,
} from './schemas';
import { financialYearOf, toCents } from './stp-report';

/** Payroll tax settings and returns (ADR-102). Whoever runs payroll; every change audited. */

export async function savePayrollTaxSettings(
  ctx: TenantContext,
  input: { defaultState: string | null },
): Promise<void> {
  requirePermission(ctx, 'payroll.manage');
  await withRls(ctx, async (tx) => {
    await tx.execute(sql`
      insert into payroll_tax_settings (tenant_id, default_state, created_by, updated_by)
      values (${ctx.tenantId}, ${input.defaultState}, ${ctx.userId}, ${ctx.userId})
      on conflict (tenant_id) do update
        set default_state = excluded.default_state, updated_by = excluded.updated_by`);
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'payroll_tax_settings',
      entityId: null,
      context: { defaultState: input.defaultState },
    });
  });
}

export async function savePayrollTaxRegistration(
  ctx: TenantContext,
  input: PayrollTaxRegistrationInput,
): Promise<void> {
  requirePermission(ctx, 'payroll.manage');
  const rules = rulesFor(input.state, financialYearOf(zonedToday(ctx.tenant.timezone)).start);
  if (rules && !rules.confirmed && (!input.enteredThreshold || !input.enteredRate)) {
    throw new AppError(
      'VALIDATION',
      'Enter the threshold and rate from the revenue office: Meroidea has no confirmed figures for this state.',
      { enteredRate: ['Enter the rate from the revenue office.'] },
    );
  }
  await withRls(ctx, async (tx) => {
    await tx.execute(sql`
      insert into payroll_tax_registrations
        (tenant_id, state, monthly_returns, concession, group_deduction, entered_threshold,
         entered_rate, created_by, updated_by)
      values (${ctx.tenantId}, ${input.state}, ${input.monthlyReturns}, ${input.concession},
              ${input.groupDeduction}::numeric, ${input.enteredThreshold}::numeric,
              ${input.enteredRate}::numeric, ${ctx.userId}, ${ctx.userId})
      on conflict (tenant_id, state) do update set
        monthly_returns = excluded.monthly_returns, concession = excluded.concession,
        group_deduction = excluded.group_deduction,
        entered_threshold = excluded.entered_threshold, entered_rate = excluded.entered_rate,
        updated_by = excluded.updated_by`);
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'payroll_tax_registration',
      entityId: null,
      context: {
        state: input.state,
        monthlyReturns: input.monthlyReturns,
        concession: input.concession,
        grouped: input.groupDeduction !== null,
      },
    });
  });
}

export async function removePayrollTaxRegistration(
  ctx: TenantContext,
  input: { state: string },
): Promise<void> {
  requirePermission(ctx, 'payroll.manage');
  await withRls(ctx, async (tx) => {
    await tx.execute(sql`
      delete from payroll_tax_registrations
      where tenant_id = ${ctx.tenantId} and state = ${input.state}`);
    await audit(tx, ctx, {
      action: 'delete',
      entityType: 'payroll_tax_registration',
      entityId: null,
      context: { state: input.state },
    });
  });
}

export async function setPayrollTaxPerson(
  ctx: TenantContext,
  input: PayrollTaxPersonInput,
): Promise<void> {
  requirePermission(ctx, 'payroll.manage');
  await withRls(ctx, async (tx) => {
    const [paid] = (await tx.execute(sql`
      select 1 as ok from payslips
      where tenant_id = ${ctx.tenantId} and employee_id = ${input.employeeId} limit 1`)) as unknown as {
      ok: number;
    }[];
    if (!paid) throw new AppError('NOT_FOUND', 'That person has no payslips.');
    if (input.state) {
      await tx.execute(sql`
        insert into payroll_tax_people (tenant_id, employee_id, state, updated_by)
        values (${ctx.tenantId}, ${input.employeeId}, ${input.state}, ${ctx.userId})
        on conflict (tenant_id, employee_id) do update
          set state = excluded.state, updated_at = now(), updated_by = excluded.updated_by`);
    } else {
      await tx.execute(sql`
        delete from payroll_tax_people
        where tenant_id = ${ctx.tenantId} and employee_id = ${input.employeeId}`);
    }
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'payroll_tax_person',
      entityId: input.employeeId,
      context: { state: input.state },
    });
  });
}

/**
 * Records a return as lodged. The figures are worked out again here, with the other wages the
 * person adds, and refused if they no longer give the tax the person saw.
 */
export async function recordPayrollTaxReturn(
  ctx: TenantContext,
  input: RecordPayrollTaxReturnInput,
): Promise<{ id: string }> {
  requirePermission(ctx, 'payroll.manage');
  return withRls(ctx, async (tx) => {
    const year = await computePayrollTaxYear(tx, ctx, input.periodStart, {
      state: input.state,
      kind: input.kind,
      periodStart: input.periodStart,
      cents: toCents(input.otherWages),
    });
    const state = year.states.find((row) => row.state === input.state);
    if (!state?.registration) {
      throw new AppError('CONFLICT', 'Register for payroll tax in this state first.');
    }
    const period =
      input.kind === 'annual'
        ? input.periodStart === year.year.start
          ? state.annual
          : null
        : state.months.find((month) => month.start === input.periodStart);
    if (!period) throw new AppError('NOT_FOUND', 'That return period was not found.');
    if (input.kind === 'monthly' && !state.registration.monthlyReturns) {
      throw new AppError('CONFLICT', 'This state is set to an annual return only.');
    }
    if (period.result.status !== 'computed') {
      throw new AppError('CONFLICT', period.result.reason);
    }
    if (input.lodgedOn < period.start || input.lodgedOn > year.today) {
      throw new AppError(
        'VALIDATION',
        'The day it was lodged: within or after the period, not in the future.',
      );
    }
    const tax = centsToAmount(period.result.taxCents);
    if (tax !== input.expectedTax) {
      throw new AppError(
        'CONFLICT',
        'The figures changed while you were looking at them. Review the return again before recording it.',
      );
    }
    const payslipCents = period.stateCents - toCents(input.otherWages);
    const [row] = (await tx
      .execute(
        sql`
      insert into payroll_tax_returns
        (tenant_id, state, kind, period_start, period_end, payslip_wages, other_wages,
         australian_wages, deduction, tax, currency, lodged_on, reference, note, created_by,
         updated_by)
      values (${ctx.tenantId}, ${input.state}, ${input.kind}, ${period.start}::date,
              ${period.end}::date, ${centsToAmount(payslipCents)}::numeric,
              ${input.otherWages}::numeric, ${centsToAmount(period.australianCents)}::numeric,
              ${centsToAmount(period.result.deductionCents)}::numeric, ${tax}::numeric,
              ${ctx.tenant.currency}, ${input.lodgedOn}::date, ${input.reference || null},
              ${input.note || null}, ${ctx.userId}, ${ctx.userId})
      returning id`,
      )
      .catch((error: unknown) => {
        if ((error as { cause?: { code?: string } }).cause?.code === '23505') {
          throw new AppError(
            'CONFLICT',
            'This return is already recorded. Void it to record it again.',
          );
        }
        throw error;
      })) as unknown as { id: string }[];
    if (!row) throw new AppError('INTERNAL', 'Could not record the return.');
    await audit(tx, ctx, {
      action: 'create',
      entityType: 'payroll_tax_return',
      entityId: row.id,
      context: { state: input.state, kind: input.kind, periodStart: period.start, tax },
    });
    return { id: row.id };
  });
}

export async function voidPayrollTaxReturn(
  ctx: TenantContext,
  input: { id: string; reason: string },
): Promise<void> {
  requirePermission(ctx, 'payroll.manage');
  await withRls(ctx, async (tx) => {
    const rows = (await tx.execute(sql`
      update payroll_tax_returns
      set voided_at = now(), void_reason = ${input.reason}, updated_by = ${ctx.userId}
      where tenant_id = ${ctx.tenantId} and id = ${input.id} and voided_at is null
      returning id`)) as unknown as { id: string }[];
    if (rows.length === 0) throw new AppError('NOT_FOUND', 'That return was not found.');
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'payroll_tax_return',
      entityId: input.id,
      context: { event: 'voided' },
    });
  });
}
