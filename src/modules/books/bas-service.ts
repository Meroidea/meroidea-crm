import 'server-only';

import { sql } from 'drizzle-orm';

import { AppError } from '@/lib/errors';
import { audit } from '@/server/audit';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';

import { parsePeriodKey } from './bas';
import { buildStatement, scheduledStatement } from './bas-queries';
import { ledgerCall } from './ledger-call';
import { formatCents } from './money';
import type { BasSettingsInput, LodgeBasInput, SaveBasDraftInput, VoidBasInput } from './schemas';

/**
 * Preparing and recording the Business Activity Statement (ADR-095). Meroidea works the
 * statement out and keeps the record; the business (or its agent) lodges it with the ATO through
 * Online services for business or the agent's portal, then records it here.
 */

export async function saveBasSettings(ctx: TenantContext, input: BasSettingsInput): Promise<void> {
  requirePermission(ctx, 'books.tax');
  if (input.paygInstalments === 'amount' && !input.instalmentAmount) {
    throw new AppError('VALIDATION', 'Give the instalment amount from your ATO notice.', {
      instalmentAmount: ['Give the instalment amount from your ATO notice.'],
    });
  }
  if (input.paygInstalments === 'rate' && !input.instalmentRate) {
    throw new AppError('VALIDATION', 'Give the instalment rate from your ATO notice.', {
      instalmentRate: ['Give the instalment rate from your ATO notice.'],
    });
  }
  await withRls(ctx, async (tx) => {
    const [settings] = (await tx.execute(
      sql`select 1 as ok from ledger_settings where tenant_id = ${ctx.tenantId}`,
    )) as unknown as { ok: number }[];
    if (!settings) throw new AppError('CONFLICT', 'Set up the books first.');
    const values = sql`${input.gstRegistered}, ${input.gstFrequency}, ${input.gstBasis},
      ${input.reportingMethod}, ${input.paygWithholding}, ${input.paygInstalments},
      ${input.instalmentAmount}::numeric, ${input.instalmentRate}::numeric,
      ${input.fuelTaxCredits}, ${input.wineEqualisationTax}, ${input.luxuryCarTax},
      ${input.fbtInstalments}, ${input.lodgesThroughAgent}, ${input.paygWithholdingFrequency},
      ${input.paygInstalmentFrequency}`;
    await tx.execute(sql`
      insert into bas_settings
        (tenant_id, gst_registered, gst_frequency, gst_basis, reporting_method, payg_withholding,
         payg_instalments, instalment_amount, instalment_rate, fuel_tax_credits,
         wine_equalisation_tax, luxury_car_tax, fbt_instalments, lodges_through_agent,
         payg_withholding_frequency, payg_instalment_frequency, created_by, updated_by)
      values (${ctx.tenantId}, ${values}, ${ctx.userId}, ${ctx.userId})
      on conflict (tenant_id) do update set
        gst_registered = excluded.gst_registered, gst_frequency = excluded.gst_frequency,
        gst_basis = excluded.gst_basis, reporting_method = excluded.reporting_method,
        payg_withholding = excluded.payg_withholding, payg_instalments = excluded.payg_instalments,
        instalment_amount = excluded.instalment_amount, instalment_rate = excluded.instalment_rate,
        fuel_tax_credits = excluded.fuel_tax_credits,
        wine_equalisation_tax = excluded.wine_equalisation_tax,
        luxury_car_tax = excluded.luxury_car_tax, fbt_instalments = excluded.fbt_instalments,
        lodges_through_agent = excluded.lodges_through_agent,
        payg_withholding_frequency = excluded.payg_withholding_frequency,
        payg_instalment_frequency = excluded.payg_instalment_frequency,
        updated_by = excluded.updated_by`);
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'bas_settings',
      entityId: null,
      context: {
        gstFrequency: input.gstFrequency,
        gstBasis: input.gstBasis,
        reportingMethod: input.reportingMethod,
        paygWithholding: input.paygWithholding,
        paygWithholdingFrequency: input.paygWithholdingFrequency,
        paygInstalments: input.paygInstalments,
        paygInstalmentFrequency: input.paygInstalmentFrequency,
      },
    });
  });
}

/** The live statement row for a period, made as a draft if there is none yet. */
async function draftFor(tx: Tx, ctx: TenantContext, key: string): Promise<string> {
  const range = parsePeriodKey(key);
  if (!range) throw new AppError('NOT_FOUND', 'That statement period was not found.');
  const [books] = (await tx.execute(
    sql`select 1 as ok from ledger_settings where tenant_id = ${ctx.tenantId}`,
  )) as unknown as { ok: number }[];
  if (!books) throw new AppError('CONFLICT', 'Set up the books first.');
  const [existing] = (await tx.execute(sql`
    select id, status from bas_returns
    where tenant_id = ${ctx.tenantId} and period_start = ${range.start}::date
      and period_end = ${range.end}::date and voided_at is null`)) as unknown as {
    id: string;
    status: string;
  }[];
  if (existing?.status === 'lodged') {
    throw new AppError('CONFLICT', 'This statement has already been lodged.');
  }
  const scheduled = await scheduledStatement(tx, ctx, key);
  if (!scheduled) throw new AppError('NOT_FOUND', 'That statement period was not found.');
  const { statement, settings } = scheduled;
  if (existing) {
    // A draft follows the settings until it is lodged: what it carries is set again each time.
    await tx.execute(sql`
      update bas_returns
      set frequency = ${statement.frequency}, form = ${statement.form},
          withholding_from = ${statement.withholdingFrom}::date,
          includes_instalments = ${statement.instalments}, includes_fbt = ${statement.fbt},
          updated_by = ${ctx.userId}
      where tenant_id = ${ctx.tenantId} and id = ${existing.id}`);
    return existing.id;
  }
  // Two people starting the same draft at once: the live-period index lets one through.
  const created = await tx
    .execute(
      sql`
    insert into bas_returns
      (tenant_id, period_start, period_end, frequency, basis, reporting_method, form,
       withholding_from, includes_instalments, includes_fbt, created_by, updated_by)
    values (${ctx.tenantId}, ${range.start}::date, ${range.end}::date, ${statement.frequency},
            ${settings.gstBasis}, ${settings.reportingMethod}, ${statement.form},
            ${statement.withholdingFrom}::date, ${statement.instalments}, ${statement.fbt},
            ${ctx.userId}, ${ctx.userId})
    returning id`,
    )
    .then(
      (rows) => (rows as unknown as { id: string }[])[0],
      (error: unknown) => {
        if ((error as { cause?: { code?: string } }).cause?.code === '23505') {
          throw new AppError(
            'CONFLICT',
            'Someone else just started this statement. Open it again.',
          );
        }
        throw error;
      },
    );
  if (!created) throw new AppError('INTERNAL', 'Could not start the statement.');
  return created.id;
}

/** Saves what was typed on a statement: adjustments, instalments, other taxes and notes. */
export async function saveBasDraft(
  ctx: TenantContext,
  input: SaveBasDraftInput,
): Promise<{ id: string }> {
  requirePermission(ctx, 'books.tax');
  return withRls(ctx, async (tx) => {
    const id = await draftFor(tx, ctx, input.periodKey);
    // Only what was typed is kept: blanks are dropped so the settings' defaults still apply.
    const manual = Object.fromEntries(
      Object.entries(input.manual).filter(([, value]) => value !== '' && value !== null),
    );
    await tx.execute(sql`
      update bas_returns
      set manual = ${JSON.stringify(manual)}::jsonb, notes = ${input.notes},
          updated_by = ${ctx.userId}
      where tenant_id = ${ctx.tenantId} and id = ${id}`);
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'bas_return',
      entityId: id,
      context: { period: input.periodKey, fields: Object.keys(manual) },
    });
    return { id };
  });
}

/**
 * Records the statement as lodged. It is worked out again inside this transaction, and refused
 * if label 9 is not what the person saw (the books changed meanwhile), or if pay is hidden from
 * them. Then `app.bas_lodge` keeps the labels, locks the period and posts the settlement.
 */
export async function lodgeBas(
  ctx: TenantContext,
  input: LodgeBasInput,
): Promise<{ id: string; settlementEntryId: string | null }> {
  requirePermission(ctx, 'books.tax');
  return withRls(ctx, async (tx) => {
    const id = await draftFor(tx, ctx, input.periodKey);
    const statement = await buildStatement(tx, ctx, input.periodKey);
    if (!statement) throw new AppError('NOT_FOUND', 'That statement period was not found.');
    const blocking = statement.checks.find((check) => check.severity === 'error');
    if (blocking) throw new AppError('CONFLICT', blocking.message);
    const { result } = statement;
    if (result.netPayable.toString() !== input.expectedNet) {
      throw new AppError(
        'CONFLICT',
        'The figures changed while you were looking at them. Review the statement again before recording it.',
      );
    }
    const l = result.labels;
    const gstWhole = l['1A'] - l['1B'];
    const paygWhole = l.W5;
    const instalment = l['5A'] - l['5B'];
    const other =
      l['1C'] - l['1D'] + (l['1E'] - l['1F']) + (l['6A'] - l['6B']) + l['7'] + (l['7C'] - l['7D']);
    const labels = Object.fromEntries(
      Object.entries(result.labels).map(([label, value]) => [label, value.toString()]),
    );
    const [row] = await ledgerCall<{ entry: string | null }>(
      tx,
      sql`select app.bas_lodge(
        ${id}::uuid, ${input.lodgedOn}::date, ${input.atoReference}, ${input.atoDocumentId},
        ${statement.period.dueDate}::date,
        ${JSON.stringify(labels)}::jsonb,
        ${formatCents(result.exact.gstOnSales)}::numeric,
        ${formatCents(result.exact.gstOnPurchases)}::numeric,
        ${gstWhole.toString()}::numeric,
        ${formatCents(result.exact.paygWithheld)}::numeric, ${paygWhole.toString()}::numeric,
        ${instalment.toString()}::numeric, ${other.toString()}::numeric,
        ${result.netPayable.toString()}::numeric, ${input.settle}
      ) as entry`,
    );
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'bas_return',
      entityId: id,
      context: {
        event: 'lodged',
        period: input.periodKey,
        basis: statement.basis,
        netPayable: result.netPayable.toString(),
        settled: input.settle,
      },
    });
    return { id, settlementEntryId: row?.entry ?? null };
  });
}

/** A lodgement recorded by mistake: kept, marked void, its settlement reversed. */
export async function voidBasLodgement(ctx: TenantContext, input: VoidBasInput): Promise<void> {
  requirePermission(ctx, 'books.tax');
  await withRls(ctx, async (tx) => {
    await ledgerCall(tx, sql`select app.bas_void(${input.id}::uuid, ${input.reason})`);
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'bas_return',
      entityId: input.id,
      context: { event: 'voided', reason: input.reason },
    });
  });
}
