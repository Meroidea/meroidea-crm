import 'server-only';

import { sql } from 'drizzle-orm';

import { AppError } from '@/lib/errors';
import { centsToAmount } from '@/modules/roster/rules';
import { audit } from '@/server/audit';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import { toCents } from './payroll-tax';
import type { RecordWorkersCompInput, WorkersCompPolicyInput } from './schemas';
import { computeWorkersComp } from './workers-comp-queries';

/** Workers' compensation policies and wage declarations (ADR-105). */

export async function saveWorkersCompPolicy(
  ctx: TenantContext,
  input: WorkersCompPolicyInput,
): Promise<void> {
  requirePermission(ctx, 'payroll.manage');
  await withRls(ctx, async (tx) => {
    const parts = sql`array[${sql.join(
      input.includedParts.map((part) => sql`${part}`),
      sql`, `,
    )}]::text[]`;
    await tx.execute(sql`
      insert into workers_comp_policies (tenant_id, state, insurer, policy_number,
        period_start_month, rate, included_parts, created_by, updated_by)
      values (${ctx.tenantId}, ${input.state}, ${input.insurer}, ${input.policyNumber},
        ${input.periodStartMonth}, ${input.rate}::numeric, ${parts}, ${ctx.userId}, ${ctx.userId})
      on conflict (tenant_id, state) do update set insurer = excluded.insurer,
        policy_number = excluded.policy_number, period_start_month = excluded.period_start_month,
        rate = excluded.rate, included_parts = excluded.included_parts,
        updated_by = excluded.updated_by`);
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'workers_comp_policy',
      entityId: null,
      context: { state: input.state, parts: input.includedParts },
    });
  });
}

export async function removeWorkersCompPolicy(
  ctx: TenantContext,
  input: { state: string },
): Promise<void> {
  requirePermission(ctx, 'payroll.manage');
  await withRls(ctx, async (tx) => {
    await tx.execute(sql`
      delete from workers_comp_policies where tenant_id = ${ctx.tenantId} and state = ${input.state}`);
    await audit(tx, ctx, {
      action: 'delete',
      entityType: 'workers_comp_policy',
      entityId: null,
      context: { state: input.state },
    });
  });
}

/** Records a wage declaration, working the wages out again with the policy's definition. */
export async function recordWorkersCompDeclaration(
  ctx: TenantContext,
  input: RecordWorkersCompInput,
): Promise<{ id: string }> {
  requirePermission(ctx, 'payroll.manage');
  return withRls(ctx, async (tx) => {
    const overview = await computeWorkersComp(tx, ctx, {
      state: input.state,
      periodStart: input.periodStart,
    });
    const policy = overview.policies.find((row) => row.policy.state === input.state);
    if (!policy) throw new AppError('CONFLICT', 'Add the policy for this state first.');
    const period = policy.periods.find((row) => row.start === input.periodStart);
    if (!period) throw new AppError('NOT_FOUND', 'That policy year was not found.');
    if (!period.ended) {
      throw new AppError('CONFLICT', 'Declare actual wages after the policy year has ended.');
    }
    if (centsToAmount(period.declaredCents) !== input.expectedPayslipWages) {
      throw new AppError(
        'CONFLICT',
        'The wages changed while you were looking at them. Review the declaration again.',
      );
    }
    if (input.declaredOn < period.start || input.declaredOn > overview.today) {
      throw new AppError('VALIDATION', 'The day it was declared cannot be in the future.');
    }
    const actual = period.declaredCents + toCents(input.otherWages);
    if (actual < 0) throw new AppError('VALIDATION', 'Wages cannot come to less than nothing.');
    const parts = sql`array[${sql.join(
      policy.policy.includedParts.map((part) => sql`${part}`),
      sql`, `,
    )}]::text[]`;
    const [row] = (await tx
      .execute(
        sql`
      insert into workers_comp_declarations (tenant_id, state, period_start, period_end,
        actual_wages, other_wages, estimated_wages, breakdown, included_parts, currency,
        declared_on, reference, created_by, updated_by)
      values (${ctx.tenantId}, ${input.state}, ${period.start}::date, ${period.end}::date,
        ${centsToAmount(actual)}::numeric, ${input.otherWages}::numeric,
        ${input.estimatedWages}::numeric, ${JSON.stringify(period.breakdown)}::jsonb, ${parts},
        ${ctx.tenant.currency}, ${input.declaredOn}::date, ${input.reference || null},
        ${ctx.userId}, ${ctx.userId})
      returning id`,
      )
      .catch((error: unknown) => {
        if ((error as { cause?: { code?: string } }).cause?.code === '23505') {
          throw new AppError(
            'CONFLICT',
            'This declaration is already recorded. Void it to record it again.',
          );
        }
        throw error;
      })) as unknown as { id: string }[];
    if (!row) throw new AppError('INTERNAL', 'Could not record the declaration.');
    await audit(tx, ctx, {
      action: 'create',
      entityType: 'workers_comp_declaration',
      entityId: row.id,
      context: {
        state: input.state,
        periodStart: period.start,
        actualWages: centsToAmount(actual),
      },
    });
    return { id: row.id };
  });
}

export async function voidWorkersCompDeclaration(
  ctx: TenantContext,
  input: { id: string; reason: string },
): Promise<void> {
  requirePermission(ctx, 'payroll.manage');
  await withRls(ctx, async (tx) => {
    const rows = (await tx.execute(sql`
      update workers_comp_declarations
      set voided_at = now(), void_reason = ${input.reason}, updated_by = ${ctx.userId}
      where tenant_id = ${ctx.tenantId} and id = ${input.id} and voided_at is null
      returning id`)) as unknown as { id: string }[];
    if (rows.length === 0) throw new AppError('NOT_FOUND', 'That declaration was not found.');
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'workers_comp_declaration',
      entityId: input.id,
      context: { event: 'voided' },
    });
  });
}
