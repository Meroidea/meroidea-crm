import 'server-only';

import { and, eq, isNull } from 'drizzle-orm';

import { dailySales } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { listTaxCodes } from '@/modules/books/queries';
import { recordMoneyInTx, voidEntryInTx } from '@/modules/books/service';
import { audit } from '@/server/audit';
import { hasFeature, hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';

import type { DailySaleInput, SalesPosting } from './schemas';
import { takingsItems } from './takings';

type SaleRow = typeof dailySales.$inferSelect;

const AMOUNT_FIELDS = ['businessDate', 'location', 'gross', 'tax'] as const;

function canPost(ctx: TenantContext): boolean {
  return (
    hasFeature(ctx, 'books') &&
    hasPermission(ctx, 'books.record') &&
    hasPermission(ctx, 'books.view')
  );
}

/** Numeric columns come back as "120.00"; compare amounts by value, not by text. */
function sameAmount(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  return Number(a) === Number(b);
}

function changedFields(row: SaleRow, input: DailySaleInput): string[] {
  const changed: string[] = [];
  if (row.businessDate !== input.businessDate) changed.push('businessDate');
  if (row.location !== input.location) changed.push('location');
  for (const field of ['gross', 'tax', 'cash', 'card', 'other'] as const) {
    if (!sameAmount(row[field], input[field])) changed.push(field);
  }
  if ((row.transactions ?? null) !== (input.transactions ?? null)) changed.push('transactions');
  if (row.notes !== input.notes) changed.push('notes');
  return changed;
}

async function taxRate(ctx: TenantContext, taxCodeId: string | null): Promise<string | null> {
  if (!taxCodeId) return null;
  const code = (await listTaxCodes(ctx)).find((row) => row.id === taxCodeId);
  if (!code) {
    throw new AppError('VALIDATION', 'Choose one of your tax codes.', {
      taxCodeId: ['Choose one of your tax codes'],
    });
  }
  return code.rate;
}

/** Posts a day to the books as money in, and links the entry to it, in the caller's transaction. */
async function postInTx(
  tx: Tx,
  ctx: TenantContext,
  sale: Pick<SaleRow, 'id' | 'businessDate' | 'location' | 'gross' | 'tax' | 'externalId'>,
  posting: SalesPosting,
  rate: string | null,
): Promise<string> {
  const items = takingsItems({
    gross: sale.gross,
    tax: sale.tax,
    incomeAccountId: posting.incomeAccountId,
    taxCodeId: posting.taxCodeId,
    rate,
  });
  if (items.length === 0)
    throw new AppError('VALIDATION', 'A day with no takings has nothing to post.');
  const entry = await recordMoneyInTx(tx, ctx, {
    kind: 'money_in',
    date: sale.businessDate,
    bankAccountId: posting.bankAccountId,
    contactName: null,
    reference: sale.externalId ? sale.externalId.slice(0, 100) : null,
    description: `Takings ${sale.businessDate}${sale.location ? `, ${sale.location}` : ''}`.slice(
      0,
      300,
    ),
    amountsAre: 'inclusive',
    items,
  });
  await tx
    .update(dailySales)
    .set({ ledgerEntryId: entry.id, postingError: null })
    .where(and(eq(dailySales.tenantId, ctx.tenantId), eq(dailySales.id, sale.id)));
  return entry.id;
}

/** Reverses a posted day's entry in the books (the original stays on record) and unlinks it. */
async function unpostInTx(tx: Tx, ctx: TenantContext, row: SaleRow, reason: string) {
  if (!row.ledgerEntryId) return;
  if (!canPost(ctx)) {
    throw new AppError(
      'FORBIDDEN',
      'This day is in the books. Someone who can record money must change it.',
    );
  }
  await voidEntryInTx(tx, ctx, { id: row.ledgerEntryId, reason });
  await tx
    .update(dailySales)
    .set({ ledgerEntryId: null })
    .where(and(eq(dailySales.tenantId, ctx.tenantId), eq(dailySales.id, row.id)));
  row.ledgerEntryId = null;
}

async function loadForWrite(tx: Tx, ctx: TenantContext, id: string): Promise<SaleRow> {
  const [row] = await tx
    .select()
    .from(dailySales)
    .where(
      and(
        eq(dailySales.tenantId, ctx.tenantId),
        eq(dailySales.id, id),
        isNull(dailySales.deletedAt),
      ),
    )
    .limit(1)
    .for('update');
  if (!row) throw new AppError('NOT_FOUND', 'That day was not found.');
  return row;
}

/**
 * Types in a day's takings, or corrects one. Correcting a day already in the books reverses its
 * entry; post it again afterwards.
 */
export async function saveDailySale(
  ctx: TenantContext,
  input: DailySaleInput & { id?: string | undefined },
): Promise<{ id: string }> {
  requirePermission(ctx, 'sales.record');
  return withRls(ctx, async (tx) => {
    if (!input.id) {
      const [created] = await tx
        .insert(dailySales)
        .values({
          tenantId: ctx.tenantId,
          ...pickInput(input),
          source: 'manual',
          currency: ctx.tenant.currency,
          createdBy: ctx.userId,
        })
        .returning({ id: dailySales.id });
      if (!created) throw new AppError('INTERNAL', 'Could not save the day.');
      await audit(tx, ctx, {
        action: 'create',
        entityType: 'daily_sale',
        entityId: created.id,
        context: { date: input.businessDate, gross: input.gross },
      });
      return created;
    }
    const row = await loadForWrite(tx, ctx, input.id);
    const changed = changedFields(row, input);
    if (changed.length === 0) return { id: row.id };
    if (changed.some((field) => (AMOUNT_FIELDS as readonly string[]).includes(field))) {
      await unpostInTx(tx, ctx, row, 'Daily sales corrected');
    }
    await tx
      .update(dailySales)
      .set(pickInput(input))
      .where(and(eq(dailySales.tenantId, ctx.tenantId), eq(dailySales.id, row.id)));
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'daily_sale',
      entityId: row.id,
      context: { fields: changed },
    });
    return { id: row.id };
  });
}

function pickInput(input: DailySaleInput) {
  return {
    businessDate: input.businessDate,
    location: input.location,
    gross: input.gross,
    tax: input.tax,
    cash: input.cash,
    card: input.card,
    other: input.other,
    transactions: input.transactions ?? null,
    notes: input.notes,
  };
}

/** Removes a day. One in the books has its entry reversed first. */
export async function deleteDailySale(ctx: TenantContext, id: string): Promise<{ id: string }> {
  requirePermission(ctx, 'sales.record');
  return withRls(ctx, async (tx) => {
    const row = await loadForWrite(tx, ctx, id);
    await unpostInTx(tx, ctx, row, 'Daily sales removed');
    await tx
      .update(dailySales)
      .set({ deletedAt: new Date() })
      .where(and(eq(dailySales.tenantId, ctx.tenantId), eq(dailySales.id, row.id)));
    await audit(tx, ctx, { action: 'delete', entityType: 'daily_sale', entityId: row.id });
    return { id: row.id };
  });
}

/** Posts a day to the books as money in: the bank account it went into and the income account. */
export async function postDailySale(
  ctx: TenantContext,
  input: SalesPosting & { id: string },
): Promise<{ id: string; entryId: string }> {
  requirePermission(ctx, 'sales.record');
  if (!canPost(ctx)) {
    throw new AppError(
      'FORBIDDEN',
      'Posting to the books needs bookkeeping and permission to record money.',
    );
  }
  const rate = await taxRate(ctx, input.taxCodeId);
  return withRls(ctx, async (tx) => {
    const row = await loadForWrite(tx, ctx, input.id);
    if (row.ledgerEntryId) throw new AppError('CONFLICT', 'This day is already in the books.');
    const entryId = await postInTx(tx, ctx, row, input, rate);
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'daily_sale',
      entityId: row.id,
      context: { posted: entryId },
    });
    return { id: row.id, entryId };
  });
}

export type SystemSaleResult = {
  id: string;
  outcome: 'applied' | 'unchanged';
  posted: boolean;
  postingError: string | null;
};

/**
 * A day's takings sent by a point of sale through a webhook key (ADR-117), as the key's person.
 * The point of sale's id for the day makes a resend update the day rather than add another. When
 * the key names accounts and bookkeeping is on, the day is posted; if posting fails the day is
 * still kept, marked with why, for someone to post by hand.
 */
export async function recordSaleFromSystem(
  ctx: TenantContext,
  input: DailySaleInput & { externalId: string; keyId: string },
  posting: SalesPosting | null,
): Promise<SystemSaleResult> {
  requirePermission(ctx, 'sales.record');
  const willPost = posting !== null && canPost(ctx);
  const rate = willPost ? await taxRate(ctx, posting.taxCodeId).catch(() => null) : null;
  return withRls(ctx, async (tx) => {
    const [existing] = await tx
      .select()
      .from(dailySales)
      .where(
        and(
          eq(dailySales.tenantId, ctx.tenantId),
          eq(dailySales.keyId, input.keyId),
          eq(dailySales.externalId, input.externalId),
        ),
      )
      .limit(1)
      .for('update');

    let row: SaleRow;
    if (existing && !existing.deletedAt) {
      const changed = changedFields(existing, input);
      if (changed.length === 0) {
        return {
          id: existing.id,
          outcome: 'unchanged',
          posted: existing.ledgerEntryId !== null,
          postingError: existing.postingError,
        };
      }
      if (changed.some((field) => (AMOUNT_FIELDS as readonly string[]).includes(field))) {
        await unpostInTx(tx, ctx, existing, 'Point of sale sent new totals');
      }
      const [updated] = await tx
        .update(dailySales)
        .set(pickInput(input))
        .where(and(eq(dailySales.tenantId, ctx.tenantId), eq(dailySales.id, existing.id)))
        .returning();
      if (!updated) throw new AppError('INTERNAL', 'Could not save the day.');
      row = updated;
      await audit(tx, ctx, {
        action: 'update',
        entityType: 'daily_sale',
        entityId: row.id,
        context: { fields: changed, via: 'webhook', keyId: input.keyId },
      });
    } else if (existing) {
      // Removed here on purpose: a resend does not bring it back.
      return { id: existing.id, outcome: 'unchanged', posted: false, postingError: null };
    } else {
      const [created] = await tx
        .insert(dailySales)
        .values({
          tenantId: ctx.tenantId,
          ...pickInput(input),
          source: 'webhook',
          keyId: input.keyId,
          externalId: input.externalId,
          currency: ctx.tenant.currency,
          createdBy: ctx.userId,
        })
        .returning();
      if (!created) throw new AppError('INTERNAL', 'Could not save the day.');
      row = created;
      await audit(tx, ctx, {
        action: 'create',
        entityType: 'daily_sale',
        entityId: row.id,
        context: { date: input.businessDate, via: 'webhook', keyId: input.keyId },
      });
    }

    if (!willPost || row.ledgerEntryId) {
      return {
        id: row.id,
        outcome: 'applied',
        posted: row.ledgerEntryId !== null,
        postingError: null,
      };
    }
    // Posting runs in a savepoint: a refusal from the books leaves the day itself saved.
    try {
      await tx.transaction((inner) => postInTx(inner, ctx, row, posting, rate));
      return { id: row.id, outcome: 'applied', posted: true, postingError: null };
    } catch (error) {
      const reason =
        error instanceof AppError
          ? error.message.slice(0, 300)
          : 'The books refused this day. Post it from Daily sales.';
      await tx
        .update(dailySales)
        .set({ postingError: reason })
        .where(and(eq(dailySales.tenantId, ctx.tenantId), eq(dailySales.id, row.id)));
      return { id: row.id, outcome: 'applied', posted: false, postingError: reason };
    }
  });
}
