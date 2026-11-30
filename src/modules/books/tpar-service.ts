import 'server-only';

import { sql } from 'drizzle-orm';

import { AppError } from '@/lib/errors';
import { audit } from '@/server/audit';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import type { TparExclusionInput, TparPayeeInput } from './schemas';

/** Payee details and exclusions for the taxable payments annual report (ADR-103). */

const duplicate = (error: unknown) => {
  if ((error as { cause?: { code?: string } }).cause?.code === '23505') {
    throw new AppError('DUPLICATE', 'There is already a payee with that name.');
  }
  throw error;
};

export async function saveTparPayee(
  ctx: TenantContext,
  input: TparPayeeInput,
): Promise<{ id: string }> {
  requirePermission(ctx, 'books.tax');
  return withRls(ctx, async (tx) => {
    const rows = (input.id
      ? await tx
          .execute(
            sql`
        update tpar_payees set name = ${input.name}, abn = ${input.abn},
          address_line1 = ${input.addressLine1}, address_line2 = ${input.addressLine2},
          suburb = ${input.suburb}, state = ${input.state}, postcode = ${input.postcode},
          phone = ${input.phone}, reportable = ${input.reportable}, updated_by = ${ctx.userId}
        where tenant_id = ${ctx.tenantId} and id = ${input.id}
        returning id`,
          )
          .catch(duplicate)
      : await tx
          .execute(
            sql`
        insert into tpar_payees (tenant_id, name, abn, address_line1, address_line2, suburb,
          state, postcode, phone, reportable, created_by, updated_by)
        values (${ctx.tenantId}, ${input.name}, ${input.abn}, ${input.addressLine1},
          ${input.addressLine2}, ${input.suburb}, ${input.state}, ${input.postcode}, ${input.phone},
          ${input.reportable}, ${ctx.userId}, ${ctx.userId})
        returning id`,
          )
          .catch(duplicate)) as unknown as { id: string }[];
    const id = rows[0]?.id;
    if (!id) throw new AppError('NOT_FOUND', 'That payee was not found.');
    await audit(tx, ctx, {
      action: input.id ? 'update' : 'create',
      entityType: 'tpar_payee',
      entityId: id,
      context: { reportable: input.reportable, hasAbn: input.abn !== null },
    });
    return { id };
  });
}

export async function deleteTparPayee(ctx: TenantContext, input: { id: string }): Promise<void> {
  requirePermission(ctx, 'books.tax');
  await withRls(ctx, async (tx) => {
    const rows = (await tx.execute(sql`
      delete from tpar_payees where tenant_id = ${ctx.tenantId} and id = ${input.id}
      returning id`)) as unknown as { id: string }[];
    if (rows.length === 0) throw new AppError('NOT_FOUND', 'That payee was not found.');
    await audit(tx, ctx, { action: 'delete', entityType: 'tpar_payee', entityId: input.id });
  });
}

/** Leaves a payment off the report with a reason, or brings it back. */
export async function setTparExclusion(
  ctx: TenantContext,
  input: TparExclusionInput,
): Promise<void> {
  requirePermission(ctx, 'books.tax');
  await withRls(ctx, async (tx) => {
    if (input.reason === null) {
      await tx.execute(sql`
        delete from tpar_exclusions
        where tenant_id = ${ctx.tenantId} and source = ${input.source}
          and source_id = ${input.sourceId}`);
    } else {
      const [exists] = (await tx.execute(
        input.source === 'bill'
          ? sql`select 1 as ok from ledger_bills where tenant_id = ${ctx.tenantId} and id = ${input.sourceId}`
          : sql`select 1 as ok from ledger_entries
                where tenant_id = ${ctx.tenantId} and id = ${input.sourceId} and kind = 'money_out'`,
      )) as unknown as { ok: number }[];
      if (!exists) throw new AppError('NOT_FOUND', 'That payment was not found.');
      await tx.execute(sql`
        insert into tpar_exclusions (tenant_id, source, source_id, reason, created_by)
        values (${ctx.tenantId}, ${input.source}, ${input.sourceId}, ${input.reason},
                ${ctx.userId})
        on conflict (tenant_id, source, source_id) do nothing`);
    }
    await audit(tx, ctx, {
      action: input.reason === null ? 'delete' : 'create',
      entityType: 'tpar_exclusion',
      entityId: input.sourceId,
      context: { source: input.source },
    });
  });
}

export async function recordTparExport(
  ctx: TenantContext,
  input: { yearStart: string },
): Promise<{ ok: true }> {
  requirePermission(ctx, 'books.tax');
  await withRls(ctx, (tx) =>
    audit(tx, ctx, {
      action: 'export',
      entityType: 'tpar_report',
      entityId: null,
      context: { yearStart: input.yearStart },
    }),
  );
  return { ok: true };
}
