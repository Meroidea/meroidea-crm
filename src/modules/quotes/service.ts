import 'server-only';

import { and, eq, sql } from 'drizzle-orm';

import { quoteLines, quotes } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { addDaysToDate, zonedToday } from '@/lib/dates';
import { formatCalendarDate, formatMoney } from '@/lib/format';
import { assertCanAccess } from '@/lib/permissions/scope';
import { recordSystemActivity } from '@/modules/activities/service';
import { assertContactVisible, assertOpportunityVisible } from '@/modules/documents/access';
import { writeInvoice } from '@/modules/invoices/service';
import { DEFAULT_PAYMENT_DAYS } from '@/modules/invoices/types';
import { quoteEmail } from '@/modules/portal/emails';
import {
  insertPortalLink,
  markPortalLinkEmailed,
  revokePortalLink,
} from '@/modules/portal/service';
import { audit } from '@/server/audit';
import { hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';
import { isEmailConfigured, sendEmail } from '@/server/email';

import { getQuote } from './queries';
import type { SaveQuoteInput } from './schemas';
import { quoteNumber, type QuoteStatus } from './types';

/**
 * Quotes (ADR-116): a priced offer to one person, optionally for one of their opportunities.
 * Staff prepare and send them; only the customer accepts or declines, through the client portal
 * (../portal/public.ts). The database's quotes_guard keeps that true for every session.
 */

/** Days a portal link sent with a quote stays open after the quote's own last day. */
const LINK_GRACE_DAYS = 7;

type Locked = {
  id: string;
  status: QuoteStatus;
  ownerUserId: string | null;
  contactId: string;
  opportunityId: string | null;
  number: number;
};

/** Locks a quote the person may manage; outside their scope it is not found. */
async function lockQuote(tx: Tx, ctx: TenantContext, id: string): Promise<Locked> {
  const [row] = await tx
    .select({
      id: quotes.id,
      status: quotes.status,
      ownerUserId: quotes.ownerUserId,
      contactId: quotes.contactId,
      opportunityId: quotes.opportunityId,
      number: quotes.number,
    })
    .from(quotes)
    .where(
      and(eq(quotes.tenantId, ctx.tenantId), eq(quotes.id, id), sql`${quotes.deletedAt} is null`),
    )
    .limit(1)
    .for('update');
  if (!row) throw new AppError('NOT_FOUND', 'That quote was not found.');
  assertCanAccess(ctx, 'quotes.view', row);
  assertCanAccess(ctx, 'quotes.manage', row);
  return row;
}

/**
 * Creates a draft, or replaces the contents of one. Totals are worked out by the database on
 * exact decimals, as for invoices. A sent quote is never edited: withdraw it and make a new one.
 */
export async function saveQuote(
  ctx: TenantContext,
  input: SaveQuoteInput,
): Promise<{ id: string; number: number }> {
  requirePermission(ctx, 'quotes.manage');
  return withRls(ctx, async (tx) => {
    // The person (and opportunity) must be within the saver's own scope, and belong together.
    await assertContactVisible(tx, ctx, input.contactId);
    if (input.opportunityId) {
      const seen = await assertOpportunityVisible(tx, ctx, input.opportunityId);
      if (seen.contactId !== input.contactId) {
        throw new AppError('VALIDATION', 'That opportunity belongs to someone else.', {
          opportunityId: ['Choose one of this person’s opportunities'],
        });
      }
    }
    const fields = {
      contactId: input.contactId,
      opportunityId: input.opportunityId,
      title: input.title,
      customerName: input.customerName,
      customerEmail: input.customerEmail,
      fromDetails: input.fromDetails,
      issueDate: input.issueDate,
      validUntil: input.validUntil,
      taxRate: input.taxRate,
      notes: input.notes,
      updatedBy: ctx.userId,
    };

    let saved: { id: string; number: number } | undefined;
    if (input.id) {
      const current = await lockQuote(tx, ctx, input.id);
      if (current.status !== 'draft') {
        throw new AppError(
          'CONFLICT',
          'Only a draft can be edited. Withdraw this quote and make a new one.',
        );
      }
      [saved] = await tx
        .update(quotes)
        .set(fields)
        .where(and(eq(quotes.tenantId, ctx.tenantId), eq(quotes.id, input.id)))
        .returning({ id: quotes.id, number: quotes.number });
      await tx
        .delete(quoteLines)
        .where(and(eq(quoteLines.tenantId, ctx.tenantId), eq(quoteLines.quoteId, input.id)));
    } else {
      // One quote number at a time per business, with no gaps from two people saving at once.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`quote:${ctx.tenantId}`}))`);
      const [next] = await tx
        .select({ number: sql<number>`coalesce(max(${quotes.number}), 0) + 1` })
        .from(quotes)
        .where(eq(quotes.tenantId, ctx.tenantId));
      [saved] = await tx
        .insert(quotes)
        .values({
          ...fields,
          tenantId: ctx.tenantId,
          number: next?.number ?? 1,
          ownerUserId: ctx.userId,
          currency: ctx.tenant.currency,
          createdBy: ctx.userId,
        })
        .returning({ id: quotes.id, number: quotes.number });
    }
    if (!saved) throw new AppError('INTERNAL', 'Could not save the quote.');
    const quoteId = saved.id;

    await tx.insert(quoteLines).values(
      input.lines.map((line, position) => ({
        tenantId: ctx.tenantId,
        quoteId,
        description: line.description,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        lineTotal: sql`round(${line.unitPrice}::numeric * ${line.quantity}::numeric, 2)`,
        position,
      })),
    );
    await tx.execute(sql`
      update quotes set
        subtotal = t.subtotal,
        tax_total = round(t.subtotal * tax_rate / 100, 2),
        total = t.subtotal + round(t.subtotal * tax_rate / 100, 2)
      from (select coalesce(sum(line_total), 0) as subtotal from quote_lines
            where tenant_id = ${ctx.tenantId} and quote_id = ${quoteId}) t
      where quotes.tenant_id = ${ctx.tenantId} and quotes.id = ${quoteId}`);

    await audit(tx, ctx, {
      action: input.id ? 'update' : 'create',
      entityType: 'quote',
      entityId: quoteId,
    });
    return saved;
  });
}

export type SentQuote = {
  sent: boolean;
  reason: string | null;
  /** Whether the email carried a portal link the customer can answer through. */
  withPortal: boolean;
};

/**
 * Emails the quote and marks it sent (a resend keeps it sent). When the client portal is on and
 * the sender may share it, the email carries a portal link narrowed to the quote's person (and
 * opportunity) so the customer can accept or decline; without it they reply to the email.
 *
 * The status and link are committed only after the email went out, so nothing is recorded as
 * sent that the customer never got. A link whose email failed is closed again at once.
 */
export async function sendQuote(ctx: TenantContext, id: string): Promise<SentQuote> {
  requirePermission(ctx, 'quotes.manage');
  const quote = await getQuote(ctx, id);
  if (!quote) throw new AppError('NOT_FOUND', 'That quote was not found.');
  if (quote.status !== 'draft' && quote.status !== 'sent') {
    throw new AppError('CONFLICT', 'Only a draft or a sent quote can be sent.');
  }
  const today = zonedToday(ctx.tenant.timezone);
  if (quote.validUntil < today) {
    return {
      sent: false,
      reason: 'This quote’s last day has passed. Withdraw it and make a new one.',
      withPortal: false,
    };
  }
  if (!quote.customerEmail) {
    return {
      sent: false,
      reason: 'Add the customer’s email address to send this quote.',
      withPortal: false,
    };
  }
  if (!isEmailConfigured()) {
    return {
      sent: false,
      reason: 'Email sending is not set up for this system yet.',
      withPortal: false,
    };
  }

  const withPortal = hasPermission(ctx, 'portal.share');
  // The link is made first (committed, unemailed) so the email can carry it.
  const link = withPortal
    ? await withRls(ctx, async (tx) => {
        await lockQuote(tx, ctx, id);
        const days =
          Math.ceil((Date.parse(quote.validUntil) - Date.parse(today)) / 86_400_000) +
          LINK_GRACE_DAYS;
        return insertPortalLink(
          tx,
          ctx,
          { contactId: quote.contactId, opportunityId: quote.opportunityId },
          days,
          'quote',
        );
      })
    : null;

  const money = (value: string) => formatMoney(value, quote.currency);
  const result = await sendEmail({
    to: quote.customerEmail,
    replyTo: ctx.email || undefined,
    ...quoteEmail({
      business: { name: ctx.tenant.name, color: ctx.tenant.primaryColor },
      customerName: quote.customerName,
      number: quoteNumber(quote.number),
      title: quote.title,
      total: money(quote.total),
      validUntil: formatCalendarDate(quote.validUntil),
      notes: quote.notes,
      link: link?.url ?? null,
    }),
  });
  if (!result.sent) {
    if (link) await closeUnsentLink(ctx, link.id);
    return { sent: false, reason: 'The email could not be sent. Try again.', withPortal: false };
  }
  if (link) await markPortalLinkEmailed(ctx, link.id);

  await withRls(ctx, async (tx) => {
    const current = await lockQuote(tx, ctx, id);
    if (current.status !== 'draft' && current.status !== 'sent') {
      // Changed while the email was on its way; the email is out, so say so honestly.
      throw new AppError('CONFLICT', 'The quote changed while it was being sent.');
    }
    await tx
      .update(quotes)
      .set({ status: 'sent', sentAt: new Date(), sentBy: ctx.userId, updatedBy: ctx.userId })
      .where(and(eq(quotes.tenantId, ctx.tenantId), eq(quotes.id, id)));
    await recordSystemActivity(tx, ctx, {
      type: 'quote',
      subject: `Quote ${quoteNumber(current.number)} sent`,
      contactId: current.contactId,
      opportunityId: current.opportunityId,
      metadata: { quoteId: id, withPortal },
    });
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'quote',
      entityId: id,
      changes: { status: [current.status, 'sent'] },
      context: { emailed: true, withPortal, portalLinkId: link?.id ?? null },
    });
  });
  return { sent: true, reason: null, withPortal };
}

async function closeUnsentLink(ctx: TenantContext, linkId: string): Promise<void> {
  await revokePortalLink(ctx, linkId).catch((error: unknown) => {
    console.error('[quotes] unsent portal link not closed', {
      name: error instanceof Error ? error.name : typeof error,
    });
  });
}

/**
 * For a quote handed over another way (printed, or attached to your own email). The customer can
 * still answer it online through a client portal link shared with them.
 */
export async function markQuoteSent(ctx: TenantContext, id: string): Promise<{ id: string }> {
  requirePermission(ctx, 'quotes.manage');
  return withRls(ctx, async (tx) => {
    const current = await lockQuote(tx, ctx, id);
    if (current.status !== 'draft') {
      throw new AppError('CONFLICT', 'Only a draft can be marked as sent.');
    }
    await tx
      .update(quotes)
      .set({ status: 'sent', sentAt: new Date(), sentBy: ctx.userId, updatedBy: ctx.userId })
      .where(and(eq(quotes.tenantId, ctx.tenantId), eq(quotes.id, id)));
    await recordSystemActivity(tx, ctx, {
      type: 'quote',
      subject: `Quote ${quoteNumber(current.number)} marked as sent`,
      contactId: current.contactId,
      opportunityId: current.opportunityId,
      metadata: { quoteId: id },
    });
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'quote',
      entityId: id,
      changes: { status: ['draft', 'sent'] },
      context: { emailed: false },
    });
    return { id };
  });
}

/** Takes a sent quote back: the customer can no longer accept it. */
export async function withdrawQuote(ctx: TenantContext, id: string): Promise<{ id: string }> {
  requirePermission(ctx, 'quotes.manage');
  return withRls(ctx, async (tx) => {
    const current = await lockQuote(tx, ctx, id);
    if (current.status !== 'sent') {
      throw new AppError(
        'CONFLICT',
        'Only a quote that is out with the customer can be withdrawn.',
      );
    }
    await tx
      .update(quotes)
      .set({ status: 'withdrawn', updatedBy: ctx.userId })
      .where(and(eq(quotes.tenantId, ctx.tenantId), eq(quotes.id, id)));
    await recordSystemActivity(tx, ctx, {
      type: 'quote',
      subject: `Quote ${quoteNumber(current.number)} withdrawn`,
      contactId: current.contactId,
      opportunityId: current.opportunityId,
      metadata: { quoteId: id },
    });
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'quote',
      entityId: id,
      changes: { status: ['sent', 'withdrawn'] },
    });
    return { id };
  });
}

/** Removes a draft, or a quote that was declined or withdrawn. An accepted quote stays. */
export async function deleteQuote(ctx: TenantContext, id: string): Promise<{ id: string }> {
  requirePermission(ctx, 'quotes.manage');
  return withRls(ctx, async (tx) => {
    const current = await lockQuote(tx, ctx, id);
    if (current.status === 'sent' || current.status === 'accepted') {
      throw new AppError(
        'CONFLICT',
        current.status === 'sent'
          ? 'Withdraw this quote before removing it.'
          : 'An accepted quote stays on record.',
      );
    }
    await tx
      .update(quotes)
      .set({ deletedAt: new Date(), updatedBy: ctx.userId })
      .where(and(eq(quotes.tenantId, ctx.tenantId), eq(quotes.id, id)));
    await audit(tx, ctx, { action: 'delete', entityType: 'quote', entityId: id });
    return { id };
  });
}

/**
 * Turns an accepted quote into a draft invoice with the same lines, tax rate and customer, in one
 * transaction, once. The invoice is a draft so its dates can be checked before it is sent.
 */
export async function raiseInvoiceFromQuote(
  ctx: TenantContext,
  id: string,
): Promise<{ invoiceId: string }> {
  requirePermission(ctx, 'quotes.manage');
  requirePermission(ctx, 'invoices.manage');
  const quote = await getQuote(ctx, id);
  if (!quote) throw new AppError('NOT_FOUND', 'That quote was not found.');
  return withRls(ctx, async (tx) => {
    const current = await lockQuote(tx, ctx, id);
    if (current.status !== 'accepted') {
      throw new AppError('CONFLICT', 'Only an accepted quote becomes an invoice.');
    }
    const [already] = await tx
      .select({ invoiceId: quotes.invoiceId })
      .from(quotes)
      .where(and(eq(quotes.tenantId, ctx.tenantId), eq(quotes.id, id)))
      .limit(1);
    if (already?.invoiceId) {
      throw new AppError('CONFLICT', 'This quote already has an invoice.');
    }
    const today = zonedToday(ctx.tenant.timezone);
    const invoice = await writeInvoice(
      tx,
      ctx,
      {
        customerName: quote.customerName,
        customerEmail: quote.customerEmail,
        customerAddress: null,
        fromDetails: quote.fromDetails,
        issueDate: today,
        dueDate: addDaysToDate(today, DEFAULT_PAYMENT_DAYS),
        taxRate: quote.taxRate,
        notes: `For quote ${quoteNumber(quote.number)}: ${quote.title}`.slice(0, 600),
        lines: quote.lines.map((line) => ({
          description: line.description,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
        })),
      },
      { fromQuoteId: id },
    );
    await tx
      .update(quotes)
      .set({ invoiceId: invoice.id, updatedBy: ctx.userId })
      .where(and(eq(quotes.tenantId, ctx.tenantId), eq(quotes.id, id)));
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'quote',
      entityId: id,
      context: { invoiceId: invoice.id },
    });
    return { invoiceId: invoice.id };
  });
}
