import 'server-only';

import { AppError } from '@/lib/errors';
import { writeReminder } from '@/modules/ai/invoice-reminders';
import { getContact } from '@/modules/contacts/queries';
import { sendInvoiceReminder } from '@/modules/invoices/service';
import { invoiceNumber } from '@/modules/invoices/types';
import { getMyName } from '@/modules/members/queries';
import { sendContactEmail } from '@/modules/outreach/service';
import { listReviewLinks } from '@/modules/reviews/queries';
import { hasFeature, hasPermission, type TenantContext } from '@/server/context';
import { serverEnv } from '@/server/env';

import { fillEmail } from './catalog';
import { emailConfigSchema } from './schemas';
import { todayFor, type Subject } from './subjects';

/**
 * The emails automations send to customers (ADR-148), prepared and sent as a person: the one the
 * rule runs as, or whoever gave the OK. Both kinds go through the module that owns the record, so
 * "do not email", daily limits, the timeline and the audit log work as if typed by hand.
 */

export type EmailStep = { type: string; config: unknown };
export type PreparedEmail = { to: string; toName: string; subject: string; body: string };

/** Told how to stop marketing, as the Spam Act 2003 requires of every such message. */
const STOP_LINE = 'If you would rather not get emails like this, reply and tell us to stop.';

export const isEmailStep = (type: string) => type === 'send_email' || type === 'remind_invoice';

/** The first live review page of the business, for “tell us how we did”. */
export async function reviewLinkUrl(ctx: TenantContext): Promise<string | null> {
  if (!hasFeature(ctx, 'reviews') || !hasPermission(ctx, 'reviews.view')) return null;
  const link = (await listReviewLinks(ctx)).find((candidate) => candidate.isActive);
  return link ? new URL(`/r/${link.publicToken}`, serverEnv().APP_URL).toString() : null;
}

/** Fills the email for this record, or says in plain words why it cannot go. */
export async function prepareEmail(
  ctx: TenantContext,
  step: EmailStep,
  subject: Subject,
): Promise<PreparedEmail> {
  if (step.type === 'remind_invoice') {
    const invoice = subject.invoice;
    if (!invoice) throw new AppError('VALIDATION', 'Only an invoice can be chased.');
    if (!invoice.customerEmail) {
      throw new AppError('VALIDATION', 'The invoice has no email address for the customer.');
    }
    const draft = writeReminder({
      invoiceId: invoice.id,
      reference: invoiceNumber(invoice.number),
      customerName: invoice.customerName,
      customerEmail: invoice.customerEmail,
      balance: invoice.balance,
      currency: invoice.currency,
      dueDate: invoice.dueDate,
      today: todayFor(ctx),
      businessName: ctx.tenant.name,
      senderName: await getMyName(ctx),
    });
    return {
      to: invoice.customerEmail,
      toName: invoice.customerName,
      subject: draft.subject,
      body: draft.body,
    };
  }

  const config = emailConfigSchema.parse(step.config);
  if (!subject.contactId) {
    throw new AppError(
      'VALIDATION',
      subject.invoice
        ? 'No contact has the email address on this invoice.'
        : 'There is no contact to email.',
    );
  }
  const contact = await getContact(ctx, subject.contactId);
  if (!contact.email) throw new AppError('VALIDATION', 'This person has no email address.');
  if (contact.anonymizedAt || contact.status === 'do_not_contact' || contact.doNotEmail) {
    throw new AppError('CONFLICT', 'This person asked not to be emailed.');
  }
  if (config.marketing && !contact.marketingConsent) {
    throw new AppError('CONFLICT', 'This person has not agreed to marketing emails.');
  }
  const wantsLink = `${config.subject} ${config.body}`.includes('{review_link}');
  const reviewLink = wantsLink ? await reviewLinkUrl(ctx) : null;
  if (wantsLink && !reviewLink) {
    throw new AppError('VALIDATION', 'Create a review link in Reviews first.');
  }
  const values = {
    name: subject.publicName,
    stage: subject.stage,
    firstName: contact.firstName,
    business: ctx.tenant.name,
    myName: await getMyName(ctx),
    reviewLink,
  };
  const body = fillEmail(config.body, values);
  return {
    to: contact.email,
    toName: contact.fullName,
    subject: fillEmail(config.subject, values).replace(/\s+/g, ' ').slice(0, 200),
    body: config.marketing ? `${body}\n\n${STOP_LINE}` : body,
  };
}

/** Sends it. `email` holds the words the person approved, which may not be the prepared ones. */
export async function sendPrepared(
  ctx: TenantContext,
  step: EmailStep,
  subject: Subject,
  email: { subject: string; body: string },
): Promise<void> {
  if (step.type === 'remind_invoice') {
    if (!subject.invoice) throw new AppError('VALIDATION', 'Only an invoice can be chased.');
    await sendInvoiceReminder(ctx, { invoiceId: subject.invoice.id, ...email });
    return;
  }
  // Consent and the address are checked again: they may have changed since it was prepared.
  await prepareEmail(ctx, step, subject);
  if (!subject.contactId) throw new AppError('VALIDATION', 'There is no contact to email.');
  await sendContactEmail(ctx, { contactId: subject.contactId, ...email, templateId: null });
}
