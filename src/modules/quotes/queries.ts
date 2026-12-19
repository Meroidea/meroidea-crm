import 'server-only';

import { and, asc, desc, eq, inArray, isNull, lt, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { contacts, opportunities, quoteLines, quotes, users } from '@/db/schema';
import { zonedToday } from '@/lib/dates';
import { assertCanAccess, scopeFilter } from '@/lib/permissions/scope';
import { hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import type { QuoteFilter } from './schemas';
import { quoteState, type QuoteDetail, type QuoteRow, type QuoteStatus } from './types';

const owners = alias(users, 'quote_owners');

const rowColumns = {
  id: quotes.id,
  number: quotes.number,
  status: quotes.status,
  title: quotes.title,
  customerName: quotes.customerName,
  contactId: quotes.contactId,
  opportunityId: quotes.opportunityId,
  issueDate: quotes.issueDate,
  validUntil: quotes.validUntil,
  total: quotes.total,
  currency: quotes.currency,
  ownerName: owners.fullName,
};

const present =
  (today: string) =>
  <T extends { status: QuoteStatus; validUntil: string }>(row: T): T & Pick<QuoteRow, 'state'> => ({
    ...row,
    state: quoteState(row.status, row.validUntil, today),
  });

/** Quotes the person may see: quotes.view, at the scope of whoever looks after each one. */
function visible(ctx: TenantContext): SQL | undefined {
  return and(
    eq(quotes.tenantId, ctx.tenantId),
    isNull(quotes.deletedAt),
    scopeFilter(ctx, 'quotes.view', { ownerUserId: quotes.ownerUserId }),
  );
}

export const QUOTE_PAGE_SIZE = 50;

/** Newest first, a page at a time. */
export async function listQuotes(
  ctx: TenantContext,
  options: { filter?: QuoteFilter; before?: number } = {},
): Promise<{ items: QuoteRow[]; nextBefore: number | null }> {
  requirePermission(ctx, 'quotes.view');
  const today = zonedToday(ctx.tenant.timezone);
  const filters: Record<QuoteFilter, SQL | undefined> = {
    all: undefined,
    draft: eq(quotes.status, 'draft'),
    open: and(eq(quotes.status, 'sent'), sql`${quotes.validUntil} >= ${today}::date`),
    accepted: eq(quotes.status, 'accepted'),
    closed: sql`(${quotes.status} in ('declined', 'withdrawn')
      or (${quotes.status} = 'sent' and ${quotes.validUntil} < ${today}::date))`,
  };
  const rows = await withRls(ctx, (tx) =>
    tx
      .select(rowColumns)
      .from(quotes)
      .leftJoin(owners, eq(owners.id, quotes.ownerUserId))
      .where(
        and(
          visible(ctx),
          filters[options.filter ?? 'all'],
          options.before ? lt(quotes.number, options.before) : undefined,
        ),
      )
      .orderBy(desc(quotes.number))
      .limit(QUOTE_PAGE_SIZE + 1),
  );
  const items = rows.slice(0, QUOTE_PAGE_SIZE).map(present(today));
  return {
    items,
    nextBefore: rows.length > QUOTE_PAGE_SIZE ? (items.at(-1)?.number ?? null) : null,
  };
}

/** A person's or an opportunity's quotes, for their record page. Empty without quotes.view. */
export async function listQuotesFor(
  ctx: TenantContext,
  record: { contactId?: string; opportunityId?: string },
): Promise<QuoteRow[]> {
  if (!hasPermission(ctx, 'quotes.view')) return [];
  if (!record.contactId && !record.opportunityId) return [];
  const today = zonedToday(ctx.tenant.timezone);
  const rows = await withRls(ctx, (tx) =>
    tx
      .select(rowColumns)
      .from(quotes)
      .leftJoin(owners, eq(owners.id, quotes.ownerUserId))
      .where(
        and(
          visible(ctx),
          record.contactId ? eq(quotes.contactId, record.contactId) : undefined,
          record.opportunityId ? eq(quotes.opportunityId, record.opportunityId) : undefined,
        ),
      )
      .orderBy(desc(quotes.number))
      .limit(20),
  );
  return rows.map(present(today));
}

/** Outside the person's scope reads as not found, exactly like a quote that does not exist. */
export async function getQuote(ctx: TenantContext, id: string): Promise<QuoteDetail | null> {
  requirePermission(ctx, 'quotes.view');
  const today = zonedToday(ctx.tenant.timezone);
  return withRls(ctx, async (tx) => {
    const [quote] = await tx
      .select({
        ...rowColumns,
        ownerUserId: quotes.ownerUserId,
        contactName: sql<string>`trim(concat_ws(' ', ${contacts.firstName}, ${contacts.lastName}))`,
        opportunityName: opportunities.name,
        customerEmail: quotes.customerEmail,
        fromDetails: quotes.fromDetails,
        notes: quotes.notes,
        taxRate: quotes.taxRate,
        subtotal: quotes.subtotal,
        taxTotal: quotes.taxTotal,
        sentAt: quotes.sentAt,
        decidedAt: quotes.decidedAt,
        decisionName: quotes.decisionName,
        decisionNote: quotes.decisionNote,
        invoiceId: quotes.invoiceId,
      })
      .from(quotes)
      .innerJoin(
        contacts,
        and(eq(contacts.tenantId, quotes.tenantId), eq(contacts.id, quotes.contactId)),
      )
      .leftJoin(
        opportunities,
        and(
          eq(opportunities.tenantId, quotes.tenantId),
          eq(opportunities.id, quotes.opportunityId),
        ),
      )
      .leftJoin(owners, eq(owners.id, quotes.ownerUserId))
      .where(and(eq(quotes.tenantId, ctx.tenantId), eq(quotes.id, id), isNull(quotes.deletedAt)))
      .limit(1);
    if (!quote) return null;
    try {
      assertCanAccess(ctx, 'quotes.view', { ownerUserId: quote.ownerUserId });
    } catch {
      return null;
    }
    const lines = await tx
      .select({
        id: quoteLines.id,
        description: quoteLines.description,
        quantity: quoteLines.quantity,
        unitPrice: quoteLines.unitPrice,
        lineTotal: quoteLines.lineTotal,
      })
      .from(quoteLines)
      .where(and(eq(quoteLines.tenantId, ctx.tenantId), eq(quoteLines.quoteId, id)))
      .orderBy(asc(quoteLines.position));
    return { ...present(today)(quote), lines };
  });
}

/** The seller details used on the most recent quote, to prefill the next one. */
export async function getLastQuoteFromDetails(ctx: TenantContext): Promise<string | null> {
  requirePermission(ctx, 'quotes.manage');
  const [row] = await withRls(ctx, (tx) =>
    tx
      .select({ fromDetails: quotes.fromDetails })
      .from(quotes)
      .where(
        and(
          eq(quotes.tenantId, ctx.tenantId),
          sql`${quotes.fromDetails} is not null`,
          scopeFilter(ctx, 'quotes.view', { ownerUserId: quotes.ownerUserId }),
        ),
      )
      .orderBy(desc(quotes.number))
      .limit(1),
  );
  return row?.fromDetails ?? null;
}

/** Counts by state for the list's tabs. */
export async function countQuotes(ctx: TenantContext): Promise<Record<QuoteFilter, number>> {
  requirePermission(ctx, 'quotes.view');
  const today = zonedToday(ctx.tenant.timezone);
  const [row] = await withRls(ctx, (tx) =>
    tx
      .select({
        all: sql<number>`count(*)::int`,
        draft: sql<number>`count(*) filter (where ${quotes.status} = 'draft')::int`,
        open: sql<number>`count(*) filter (where ${quotes.status} = 'sent' and ${quotes.validUntil} >= ${today}::date)::int`,
        accepted: sql<number>`count(*) filter (where ${quotes.status} = 'accepted')::int`,
        closed: sql<number>`count(*) filter (where ${inArray(quotes.status, ['declined', 'withdrawn'])} or (${quotes.status} = 'sent' and ${quotes.validUntil} < ${today}::date))::int`,
      })
      .from(quotes)
      .where(visible(ctx)),
  );
  return row ?? { all: 0, draft: 0, open: 0, accepted: 0, closed: 0 };
}
