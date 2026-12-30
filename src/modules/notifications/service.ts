import 'server-only';

import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';

import { notifications, users } from '@/db/schema';
import type { TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';
import { sendEmail } from '@/server/email';
import { serverEnv } from '@/server/env';
import { renderEmail } from '@/server/email-template';

/**
 * What a notice is about. The email for each kind says only that something is waiting and links
 * to it: names and details of leads stay inside the workspace, out of inboxes (rules/security.md).
 */
export const NOTIFICATION_EMAIL: Record<string, string> = {
  lead_assigned: 'A new lead has been assigned to you',
  handover_received: 'A lead has been handed over to you to accept',
  handover_accepted: 'A lead you handed over was accepted',
  handover_rejected: 'A lead you handed over was returned to you',
  stage_assigned: 'An opportunity has moved into a stage you are responsible for',
  approval_requested: 'An opportunity is waiting for your approval',
  approval_decided: 'Your approval request has been answered',
  lead_unassigned: 'Leads are waiting to be assigned',
  first_contact_overdue: 'A lead is waiting for its first contact',
  acceptance_overdue: 'A handed-over lead is waiting to be accepted',
  stale_lead: 'A lead needs a follow-up',
  stale_opportunity: 'An opportunity needs a follow-up',
  task_overdue: 'You have an overdue task',
  enquiry_received: 'A new enquiry arrived from your website',
  features_enabled: 'New features have been switched on for your business',
  conversation_assigned: 'A customer conversation has been assigned to you',
  conversation_message: 'A customer has written to you',
  sla_at_risk: 'A ticket is close to missing its response target',
  sla_breached: 'A ticket has missed its response target',
  document_expiring: 'A document is due to expire soon',
  document_expired: 'A document has expired',
  document_overdue: 'A requested document is overdue',
  document_uploaded: 'A customer uploaded a document',
  staff_document_expiring: 'A staff document is due to expire soon',
  staff_document_expired: 'A staff document has expired',
  staff_document_uploaded: 'A staff member sent in a document to check',
  my_document_expiring: 'One of your documents is due to expire soon',
  my_document_expired: 'One of your documents has expired',
  pay_change_signed: 'A staff member signed a change to their pay conditions',
  pay_change_declined: 'A staff member declined a change to their pay conditions',
  award_rates_changed: 'Award pay rates have changed for your staff',
  award_level_needed: 'A staff member’s award level needs confirming',
  my_pay_rates_changed: 'Your award pay rates have been updated',
  calendar_shared: 'You have been added to a date on the calendar',
  calendar_reminder: 'A reminder on your calendar is due',
  calendar_changed: 'A date you were added to has changed',
  quote_decided: 'A customer answered a quote',
  automation: 'An automation has something for you',
  automation_approval: 'An automation has prepared an email for you to check',
};

export type NoticeInput = {
  userId: string;
  type: keyof typeof NOTIFICATION_EMAIL;
  /** Shown in the workspace only. */
  title: string;
  body?: string | null;
  url: string;
  dedupeKey?: string | null;
  /** Also send an email (sent after the change is saved; see deliverEmails). */
  email?: boolean;
};

export type PendingEmail = {
  userId: string;
  type: string;
  url: string;
  /** The notification it is about, when it is one already stored (alerts). */
  id?: string;
};

/**
 * Records notices inside the caller's transaction. Returns the emails to send once that
 * transaction has committed, so a notice is never emailed about a change that rolled back.
 * Nobody is notified about their own action.
 */
export async function notify(
  tx: Tx,
  ctx: { tenantId: string; userId: string | null },
  notices: NoticeInput[],
): Promise<PendingEmail[]> {
  const wanted = notices.filter((notice) => notice.userId !== ctx.userId);
  if (wanted.length === 0) return [];
  await tx
    .insert(notifications)
    .values(
      wanted.map((notice) => ({
        tenantId: ctx.tenantId,
        userId: notice.userId,
        type: notice.type,
        title: notice.title.slice(0, 200),
        body: notice.body?.slice(0, 500) ?? null,
        url: notice.url,
        dedupeKey: notice.dedupeKey ?? null,
      })),
    )
    .onConflictDoNothing();
  return wanted
    .filter((notice) => notice.email)
    .map((notice) => ({ userId: notice.userId, type: notice.type, url: notice.url }));
}

/**
 * Notices about something that keeps happening (a customer writing again, ADR-128): one row per
 * person and `dedupeKey`. While it is unread a repeat changes nothing; once read, a repeat brings
 * the same row back as new, so a long chat never fills the list. In the workspace only, no email.
 * With `everyTime`, a repeat counts as new while unread too (an email is not a line of a chat).
 */
export async function notifyRepeating(
  tx: Tx,
  tenantId: string,
  notices: (NoticeInput & { dedupeKey: string })[],
  options: { everyTime?: boolean } = {},
): Promise<void> {
  if (notices.length === 0) return;
  await tx
    .insert(notifications)
    .values(
      notices.map((notice) => ({
        tenantId,
        userId: notice.userId,
        type: notice.type,
        title: notice.title.slice(0, 200),
        url: notice.url,
        dedupeKey: notice.dedupeKey,
      })),
    )
    .onConflictDoUpdate({
      target: [notifications.tenantId, notifications.userId, notifications.dedupeKey],
      set: { title: sql`excluded.title`, readAt: null, createdAt: sql`now()` },
      setWhere: options.everyTime ? undefined : isNotNull(notifications.readAt),
    });
}

/**
 * Records notices in their own transaction and emails those that ask for it, for work that is not
 * part of another change: an automation step (ADR-114). Unlike notify() inside a person's own
 * action, the person it runs as is told too, because they did not do it by hand.
 */
export async function sendNotices(ctx: TenantContext, notices: NoticeInput[]): Promise<number> {
  if (notices.length === 0) return 0;
  const pending = await withRls(ctx, (tx) =>
    notify(tx, { tenantId: ctx.tenantId, userId: null }, notices),
  );
  await deliverEmails(ctx, pending);
  return notices.length;
}

/** Sends the emails notify() returned. Best effort: a failed email never undoes the change. */
export async function deliverEmails(ctx: TenantContext, pending: PendingEmail[]): Promise<void> {
  if (pending.length === 0) return;
  const recipients = await withRls(ctx, (tx) =>
    tx
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(
        inArray(
          users.id,
          pending.map((item) => item.userId),
        ),
      ),
  );
  await sendNoticeEmails(ctx.tenant.name, pending, recipients);
}

/**
 * The emails themselves, once the recipients' addresses are known. Public intake (a website
 * form has no session) looks the addresses up its own way and calls this directly.
 *
 * Notices of one kind for one person go as a single email ("8 of these are waiting"), not one
 * each: an upload or a sweep can raise dozens at once. Sent one after another rather than all at
 * once. Returns the notices whose email could not be sent, so they can be tried again.
 */
export async function sendNoticeEmails(
  businessName: string,
  pending: PendingEmail[],
  recipients: { id: string; email: string }[],
): Promise<{ failed: PendingEmail[] }> {
  const appUrl = serverEnv().APP_URL;
  const groups = new Map<string, PendingEmail[]>();
  for (const item of pending) {
    const key = `${item.userId}|${item.type}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const failed: PendingEmail[] = [];
  for (const items of groups.values()) {
    const first = items[0];
    if (!first) continue;
    const to = recipients.find((recipient) => recipient.id === first.userId)?.email;
    if (!to) continue;
    const subject = NOTIFICATION_EMAIL[first.type] ?? 'You have a new notification';
    const many = items.length > 1;
    const link = new URL(many ? '/notifications' : first.url, appUrl).toString();
    const intro = many
      ? `${subject} in ${businessName} on Meroidea, and ${items.length - 1} more like it.`
      : `${subject} in ${businessName} on Meroidea.`;
    // Names and details stay inside the workspace (rules/security.md): the email only says what
    // kind of thing is waiting, and links to it.
    const result = await sendEmail({
      to,
      subject: many ? `${subject} (${items.length})` : subject,
      ...renderEmail({
        sender: { kind: 'platform' },
        preheader: intro,
        heading: subject,
        blocks: [
          { type: 'paragraph', text: intro },
          { type: 'button', label: `Open ${many ? 'them' : 'it'} in Meroidea`, url: link },
        ],
        reason: `You received this because you have a login in ${businessName} on Meroidea.`,
      }),
    });
    // Not set up is not a failure to retry: nothing would change on the next run.
    if (!result.sent && result.reason === 'failed') failed.push(...items);
  }
  return { failed };
}

/** Marks the person's own notices as read. One that is not theirs is left alone. */
export async function markRead(ctx: TenantContext, ids: string[]): Promise<{ ids: string[] }> {
  return withRls(ctx, async (tx) => {
    await tx
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.tenantId, ctx.tenantId),
          eq(notifications.userId, ctx.userId),
          isNull(notifications.readAt),
          inArray(notifications.id, ids),
        ),
      );
    return { ids };
  });
}
