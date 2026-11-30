import 'server-only';

import { sql } from 'drizzle-orm';

import { AppError } from '@/lib/errors';
import { audit } from '@/server/audit';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import { fbtYearDates, grossValueCents, ratesFor, taxableValueCents } from './fbt';
import { formatCents, toCents } from './money';
import type { FbtBenefitInput } from './schemas';

/** Fringe benefits (ADR-104): values worked out here from the inputs, never taken from the browser. */

const cents = (value: string | undefined) => Number(toCents(value ?? ''));
const rateBasisPoints = (value: string | undefined) => {
  const [whole = '0', fraction = ''] = (value || '0').split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2));
};

export async function saveFbtBenefit(
  ctx: TenantContext,
  input: FbtBenefitInput,
): Promise<{ id: string; taxableValue: string }> {
  requirePermission(ctx, 'books.tax');
  const rates = ratesFor(input.fbtYear);
  if (!rates) {
    throw new AppError('CONFLICT', 'Meroidea has no FBT rates for that year yet.');
  }
  const { days } = fbtYearDates(input.fbtYear);
  if ((input.daysAvailable ?? 0) > days || (input.loanDays ?? 0) > days) {
    throw new AppError('VALIDATION', `The FBT year has ${days} days.`);
  }
  const gross = grossValueCents(
    input.category,
    {
      car:
        input.category === 'car_statutory'
          ? {
              baseValueCents: cents(input.baseValue),
              daysAvailable: input.daysAvailable ?? 0,
              heldFourYears: input.heldFourYears ?? false,
            }
          : undefined,
      operating:
        input.category === 'car_operating'
          ? {
              operatingCostsCents: cents(input.operatingCosts),
              businessUsePercent: input.businessUsePercent ?? 0,
            }
          : undefined,
      loan:
        input.category === 'loan'
          ? {
              balanceCents: cents(input.loanBalance),
              actualRateBasisPoints: rateBasisPoints(input.loanRate),
              days: input.loanDays ?? 0,
            }
          : undefined,
      valueCents: cents(input.value),
    },
    rates,
    days,
  );
  const taxable = taxableValueCents(gross, cents(input.employeeContribution));
  const inputs = Object.fromEntries(
    Object.entries({
      baseValue: input.baseValue,
      daysAvailable: input.daysAvailable,
      heldFourYears: input.heldFourYears,
      operatingCosts: input.operatingCosts,
      businessUsePercent: input.businessUsePercent,
      loanBalance: input.loanBalance,
      loanRate: input.loanRate,
      loanDays: input.loanDays,
      value: input.value,
    }).filter(([, value]) => value !== undefined && value !== ''),
  );
  const grossValue = formatCents(BigInt(gross));
  const taxableValue = formatCents(BigInt(taxable));
  return withRls(ctx, async (tx) => {
    const rows = (input.id
      ? await tx.execute(sql`
          update fbt_benefits set fbt_year = ${input.fbtYear}, recipient = ${input.recipient},
            category = ${input.category}, description = ${input.description},
            gst_creditable = ${input.gstCreditable}, inputs = ${JSON.stringify(inputs)}::jsonb,
            employee_contribution = ${input.employeeContribution}::numeric,
            gross_value = ${grossValue}::numeric, taxable_value = ${taxableValue}::numeric,
            updated_by = ${ctx.userId}
          where tenant_id = ${ctx.tenantId} and id = ${input.id} and deleted_at is null
          returning id`)
      : await tx.execute(sql`
          insert into fbt_benefits (tenant_id, fbt_year, recipient, category, description,
            gst_creditable, inputs, employee_contribution, gross_value, taxable_value,
            created_by, updated_by)
          values (${ctx.tenantId}, ${input.fbtYear}, ${input.recipient}, ${input.category},
            ${input.description}, ${input.gstCreditable}, ${JSON.stringify(inputs)}::jsonb,
            ${input.employeeContribution}::numeric, ${grossValue}::numeric,
            ${taxableValue}::numeric, ${ctx.userId}, ${ctx.userId})
          returning id`)) as unknown as { id: string }[];
    const id = rows[0]?.id;
    if (!id) throw new AppError('NOT_FOUND', 'That benefit was not found.');
    await audit(tx, ctx, {
      action: input.id ? 'update' : 'create',
      entityType: 'fbt_benefit',
      entityId: id,
      context: { fbtYear: input.fbtYear, category: input.category },
    });
    return { id, taxableValue };
  });
}

export async function deleteFbtBenefit(ctx: TenantContext, input: { id: string }): Promise<void> {
  requirePermission(ctx, 'books.tax');
  await withRls(ctx, async (tx) => {
    const rows = (await tx.execute(sql`
      update fbt_benefits set deleted_at = now(), updated_by = ${ctx.userId}
      where tenant_id = ${ctx.tenantId} and id = ${input.id} and deleted_at is null
      returning id`)) as unknown as { id: string }[];
    if (rows.length === 0) throw new AppError('NOT_FOUND', 'That benefit was not found.');
    await audit(tx, ctx, { action: 'delete', entityType: 'fbt_benefit', entityId: input.id });
  });
}

export async function recordFbtExport(
  ctx: TenantContext,
  input: { fbtYear: number },
): Promise<{ ok: true }> {
  requirePermission(ctx, 'books.tax');
  await withRls(ctx, (tx) =>
    audit(tx, ctx, {
      action: 'export',
      entityType: 'fbt_return',
      entityId: null,
      context: { fbtYear: input.fbtYear },
    }),
  );
  return { ok: true };
}
