import 'server-only';

import { zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { formatCalendarDate } from '@/lib/format';
import { findContactIdByEmail, getContact } from '@/modules/contacts/queries';
import { getTicket } from '@/modules/helpdesk/queries';
import { getItem } from '@/modules/inventory/queries';
import { getInvoice } from '@/modules/invoices/queries';
import { invoiceNumber, type InvoiceDetail } from '@/modules/invoices/types';
import { getOpportunity } from '@/modules/opportunities/queries';
import { getQuote } from '@/modules/quotes/queries';
import { quoteNumber } from '@/modules/quotes/types';
import { listReviews } from '@/modules/reviews/queries';
import { getTaskSummary } from '@/modules/tasks/queries';
import { listLeaveRequests } from '@/modules/timeoff/queries';
import { hasPermission, type TenantContext } from '@/server/context';

/** What an automation is about, read as a person through the module's own queries. */
export type Subject = {
  id: string;
  type: string;
  /** For the team: what a task or notice calls it. */
  name: string;
  /** For the customer: what an email to them may call it. */
  publicName: string;
  stage: string | null;
  pipelineId: string | null;
  stageId: string | null;
  ownerUserId: string | null;
  url: string;
  /** Whom an email goes to. */
  contactId: string | null;
  opportunityId: string | null;
  invoice: InvoiceDetail | null;
  supplierItemId: string | null;
  reorderQuantity: string | null;
  /** Why there is nothing left to do: paid, answered, done… Null while the rule still applies. */
  settled: string | null;
};

export type EventInfo = {
  type: string;
  subjectType: string;
  subjectId: string;
  payload: unknown;
};

const notFound = () => new AppError('NOT_FOUND', 'That record was not found.');

/**
 * Reads the record as it stands now. `resumed` is true after a wait: an opportunity that has since
 * moved on no longer needs the follow-up written for the stage it was in.
 */
export async function loadSubject(
  ctx: TenantContext,
  event: EventInfo,
  options: { resumed?: boolean; ruleName?: string } = {},
): Promise<Subject> {
  const base: Omit<Subject, 'name' | 'publicName' | 'url'> = {
    id: event.subjectId,
    type: event.subjectType,
    stage: null,
    pipelineId: null,
    stageId: null,
    ownerUserId: null,
    contactId: null,
    opportunityId: null,
    invoice: null,
    supplierItemId: null,
    reorderQuantity: null,
    settled: null,
  };

  switch (event.subjectType) {
    case 'opportunity': {
      const opportunity = await getOpportunity(ctx, event.subjectId);
      const payload = (event.payload ?? {}) as Record<string, unknown>;
      const movedOn =
        event.type === 'opportunity.stage_changed' &&
        options.resumed === true &&
        opportunity.stageId !== payload.toStageId;
      const closed = event.type === 'opportunity.stale' && opportunity.status !== 'open';
      return {
        ...base,
        name: opportunity.name,
        publicName: opportunity.name,
        stage: opportunity.stageName,
        pipelineId: opportunity.pipelineId,
        stageId: opportunity.stageId,
        ownerUserId: opportunity.ownerUserId,
        contactId: opportunity.contactId,
        opportunityId: opportunity.id,
        url: `/opportunities/${opportunity.id}`,
        settled: movedOn ? 'It has moved to another stage since.' : closed ? 'It is closed.' : null,
      };
    }
    case 'contact': {
      const contact = await getContact(ctx, event.subjectId);
      return {
        ...base,
        name: contact.fullName,
        publicName: contact.fullName,
        ownerUserId: contact.ownerUserId,
        contactId: contact.id,
        url: `/contacts/${contact.id}`,
      };
    }
    case 'quote': {
      const quote = await getQuote(ctx, event.subjectId);
      if (!quote) throw notFound();
      const unanswered = event.type === 'quote.unanswered';
      return {
        ...base,
        name: `quote ${quoteNumber(quote.number)} for ${quote.customerName}`,
        publicName: `quote ${quoteNumber(quote.number)}`,
        ownerUserId: quote.ownerUserId,
        contactId: quote.contactId,
        url: `/quotes/${quote.id}`,
        settled:
          unanswered && quote.state !== 'sent'
            ? quote.state === 'expired'
              ? 'The quote has expired.'
              : 'The quote has been answered or withdrawn.'
            : null,
      };
    }
    case 'invoice': {
      const invoice = await getInvoice(ctx, event.subjectId);
      if (!invoice) throw notFound();
      const owed = invoice.status === 'sent' && Number(invoice.balance) > 0;
      const contactId =
        invoice.customerEmail && hasPermission(ctx, 'contacts.view')
          ? await findContactIdByEmail(ctx, invoice.customerEmail)
          : null;
      return {
        ...base,
        name: `invoice ${invoiceNumber(invoice.number)} for ${invoice.customerName}`,
        publicName: `invoice ${invoiceNumber(invoice.number)}`,
        contactId,
        invoice,
        url: `/invoices/${invoice.id}`,
        settled:
          event.type === 'invoice.overdue' && !owed ? 'Nothing is owed on it any more.' : null,
      };
    }
    case 'task': {
      const task = await getTaskSummary(ctx, event.subjectId);
      if (!task) throw notFound();
      return {
        ...base,
        name: task.title,
        publicName: task.title,
        ownerUserId: task.assignedTo,
        contactId: task.contactId,
        opportunityId: task.opportunityId,
        url: task.contactId ? `/contacts/${task.contactId}` : '/tasks?view=overdue',
        settled: task.status !== 'open' ? 'The task is done or cancelled.' : null,
      };
    }
    case 'ticket': {
      const ticket = await getTicket(ctx, event.subjectId);
      if (!ticket) throw notFound();
      return {
        ...base,
        name: `ticket #${ticket.number}: ${ticket.subject}`,
        publicName: `ticket #${ticket.number}`,
        contactId: ticket.contactId,
        url: `/helpdesk/${ticket.id}`,
      };
    }
    case 'review': {
      const [review] = await listReviews(ctx, { id: event.subjectId });
      if (!review) throw notFound();
      return {
        ...base,
        name: `${review.rating}-star review${review.customerName ? ` from ${review.customerName}` : ''}`,
        publicName: 'your review',
        contactId: review.contactId,
        url: '/reviews',
      };
    }
    case 'leave_request': {
      const [leave] = await listLeaveRequests(ctx, { scope: 'everyone', id: event.subjectId });
      if (!leave) throw notFound();
      const dates =
        leave.startsOn === leave.endsOn
          ? formatCalendarDate(leave.startsOn)
          : `${formatCalendarDate(leave.startsOn)} to ${formatCalendarDate(leave.endsOn)}`;
      return {
        ...base,
        name: `${leave.personName}: ${leave.leaveTypeName}, ${dates}`,
        publicName: 'leave request',
        url: '/time-off?view=team',
        settled: leave.status !== 'pending' ? 'The request has been answered.' : null,
      };
    }
    case 'automation':
      return {
        ...base,
        name: options.ruleName ?? 'Automation',
        publicName: ctx.tenant.name,
        url: '/dashboard',
      };
    default: {
      const item = await getItem(ctx, event.subjectId);
      if (!item) throw new AppError('NOT_FOUND', 'That item was not found.');
      return {
        ...base,
        name: item.name,
        publicName: item.name,
        url: `/inventory/${item.id}`,
        supplierItemId: item.supplierItemId,
        reorderQuantity: item.reorderQuantity,
      };
    }
  }
}

/** Where a run's record lives, for the log. */
export function subjectHref(type: string, id: string): string | null {
  const pages: Record<string, string> = {
    opportunity: `/opportunities/${id}`,
    inventory_item: `/inventory/${id}`,
    contact: `/contacts/${id}`,
    quote: `/quotes/${id}`,
    invoice: `/invoices/${id}`,
    ticket: `/helpdesk/${id}`,
    review: '/reviews',
    task: '/tasks',
    leave_request: '/time-off',
  };
  return pages[type] ?? null;
}

export const todayFor = (ctx: TenantContext) => zonedToday(ctx.tenant.timezone);
