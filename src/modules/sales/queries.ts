import 'server-only';

import { and, desc, eq, gte, isNull, lte } from 'drizzle-orm';

import { dailySales, webhookKeys } from '@/db/schema';
import { listAccounts, listBankOptions, listTaxCodes } from '@/modules/books/queries';
import { hasFeature, hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

export type DailySaleRow = {
  id: string;
  businessDate: string;
  location: string;
  source: 'webhook' | 'manual';
  sourceName: string | null;
  gross: string;
  tax: string;
  cash: string | null;
  card: string | null;
  other: string | null;
  transactions: number | null;
  notes: string | null;
  posted: boolean;
  postingError: string | null;
};

/** The days in a range (newest first), at most 400: a year of one location, or a quarter of four. */
export async function listDailySales(
  ctx: TenantContext,
  range: { from: string; to: string },
): Promise<DailySaleRow[]> {
  requirePermission(ctx, 'sales.view');
  const rows = await withRls(ctx, (tx) =>
    tx
      .select({
        id: dailySales.id,
        businessDate: dailySales.businessDate,
        location: dailySales.location,
        source: dailySales.source,
        sourceName: webhookKeys.name,
        gross: dailySales.gross,
        tax: dailySales.tax,
        cash: dailySales.cash,
        card: dailySales.card,
        other: dailySales.other,
        transactions: dailySales.transactions,
        notes: dailySales.notes,
        ledgerEntryId: dailySales.ledgerEntryId,
        postingError: dailySales.postingError,
      })
      .from(dailySales)
      .leftJoin(
        webhookKeys,
        and(eq(webhookKeys.tenantId, dailySales.tenantId), eq(webhookKeys.id, dailySales.keyId)),
      )
      .where(
        and(
          eq(dailySales.tenantId, ctx.tenantId),
          isNull(dailySales.deletedAt),
          gte(dailySales.businessDate, range.from),
          lte(dailySales.businessDate, range.to),
        ),
      )
      .orderBy(desc(dailySales.businessDate), dailySales.location)
      .limit(400),
  );
  return rows.map(({ ledgerEntryId, ...row }) => ({
    ...row,
    source: row.source as DailySaleRow['source'],
    posted: ledgerEntryId !== null,
  }));
}

/** Where a day's takings can be posted, or null when this person cannot post to the books. */
export async function getSalesPostingChoices(ctx: TenantContext): Promise<{
  banks: { id: string; label: string }[];
  incomeAccounts: { id: string; label: string }[];
  taxCodes: { id: string; label: string }[];
} | null> {
  if (
    !hasFeature(ctx, 'books') ||
    !hasPermission(ctx, 'books.record') ||
    !hasPermission(ctx, 'books.view')
  ) {
    return null;
  }
  const banks = await listBankOptions(ctx);
  if (!banks || banks.length === 0) return null;
  const [accounts, taxCodes] = await Promise.all([listAccounts(ctx), listTaxCodes(ctx)]);
  return {
    banks,
    incomeAccounts: accounts
      .filter((account) => account.type === 'income')
      .map((account) => ({ id: account.id, label: `${account.code} · ${account.name}` })),
    taxCodes: taxCodes
      .filter((code) => code.appliesTo !== 'purchases')
      .map((code) => ({ id: code.id, label: `${code.code} · ${code.name} (${code.rate}%)` })),
  };
}
