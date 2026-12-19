import 'server-only';

import { and, eq, isNull, sql } from 'drizzle-orm';

import { contacts, portalLinks, users } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { recordSystemActivity } from '@/modules/activities/service';
import { assertContactVisible, assertOpportunityVisible } from '@/modules/documents/access';
import { audit } from '@/server/audit';
import { createLinkToken } from '@/server/crypto';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';
import { isEmailConfigured, sendEmail } from '@/server/email';
import { serverEnv } from '@/server/env';

import { portalLinkEmail } from './emails';
import type { CreatePortalLinkInput } from './schemas';

/**
 * The client portal, staff side (ADR-116): a private link for one customer to follow their own
 * opportunities and projects, answer quotes and upload what was asked for. The link is their only
 * credential; ./public.ts is their side. Only its sha256 is stored.
 */

const DAY = 86_400_000;
/** The longest a link may stay open; the database refuses anything later. */
export const MAX_PORTAL_DAYS = 90;
export const portalUrl = (token: string) => `${serverEnv().APP_URL}/portal/${token}`;

export type PortalRecord = {
  contactId: string;
  opportunityId: string | null;
  firstName: string;
  email: string | null;
};

/**
 * The person (and, if narrowed, their opportunity) a link would show, after the sender's own
 * scope check: a record outside it is not found, exactly like one that does not exist.
 */
export async function portalRecord(
  tx: Tx,
  ctx: TenantContext,
  target: { contactId: string | null; opportunityId: string | null },
): Promise<PortalRecord> {
  const seen = target.opportunityId
    ? await assertOpportunityVisible(tx, ctx, target.opportunityId)
    : await assertContactVisible(tx, ctx, target.contactId!);
  if (target.contactId && seen.contactId !== target.contactId) {
    throw new AppError('NOT_FOUND', 'That record was not found.');
  }
  const [person] = await tx
    .select({
      firstName: contacts.firstName,
      email: contacts.email,
      anonymizedAt: contacts.anonymizedAt,
    })
    .from(contacts)
    .where(and(eq(contacts.tenantId, ctx.tenantId), eq(contacts.id, seen.contactId)))
    .limit(1);
  if (!person || person.anonymizedAt) throw new AppError('NOT_FOUND', 'That record was not found.');
  return {
    contactId: seen.contactId,
    opportunityId: seen.opportunityId,
    firstName: person.firstName,
    email: person.email?.trim().toLowerCase() || null,
  };
}

/** Saves a new link inside the caller's transaction and returns its address, shown once. */
export async function insertPortalLink(
  tx: Tx,
  ctx: TenantContext,
  record: Pick<PortalRecord, 'contactId' | 'opportunityId'>,
  days: number,
  why: 'shared' | 'quote',
): Promise<{ id: string; url: string; expiresAt: Date }> {
  requirePermission(ctx, 'portal.share');
  const { token, hash } = createLinkToken();
  const expiresAt = new Date(Date.now() + Math.min(days, MAX_PORTAL_DAYS) * DAY);
  const [created] = await tx
    .insert(portalLinks)
    .values({
      tenantId: ctx.tenantId,
      contactId: record.contactId,
      opportunityId: record.opportunityId,
      tokenHash: hash,
      expiresAt,
      emailed: false,
      createdBy: ctx.userId,
    })
    .returning({ id: portalLinks.id });
  if (!created) throw new AppError('INTERNAL', 'Could not create the link.');
  await audit(tx, ctx, {
    action: 'create',
    entityType: 'portal_link',
    entityId: created.id,
    context: { contactId: record.contactId, opportunityId: record.opportunityId, days, why },
  });
  return { id: created.id, url: portalUrl(token), expiresAt };
}

/** Records that a link's email went out; best effort, since the link works either way. */
export async function markPortalLinkEmailed(ctx: TenantContext, id: string): Promise<void> {
  await withRls(ctx, (tx) =>
    tx.execute(sql`select app.mark_portal_link_emailed(${id}::uuid)`),
  ).catch((error: unknown) => {
    console.error('[portal] link email not recorded', {
      name: error instanceof Error ? error.name : typeof error,
    });
  });
}

async function myName(tx: Tx, ctx: TenantContext): Promise<string> {
  const [me] = await tx
    .select({ fullName: users.fullName })
    .from(users)
    .where(eq(users.id, ctx.userId))
    .limit(1);
  return me?.fullName || ctx.email;
}

export type SharedPortalLink = {
  id: string;
  emailed: boolean;
  /** True when an email was asked for and could not be sent; the link is then shown instead. */
  emailFailed: boolean;
  /** Shown once to the sender when it was not emailed; never stored. */
  link: string | null;
};

/**
 * Shares the portal with a customer. Committed before any email goes out, for the reasons given
 * for upload links (ADR-106 §16): a slow mail service must not hold locks, and a timeout after
 * delivery must not leave the customer with a link that was rolled back.
 */
export async function createPortalLink(
  ctx: TenantContext,
  input: CreatePortalLinkInput,
): Promise<SharedPortalLink> {
  requirePermission(ctx, 'portal.share');
  const saved = await withRls(ctx, async (tx) => {
    const record = await portalRecord(tx, ctx, input);
    if (input.delivery === 'email' && !record.email) {
      throw new AppError(
        'VALIDATION',
        'This person has no email address. Choose to copy the link instead.',
        { delivery: ['No email address'] },
      );
    }
    const link = await insertPortalLink(tx, ctx, record, input.days, 'shared');
    await recordSystemActivity(tx, ctx, {
      type: 'portal',
      subject: 'Client portal shared with the customer',
      contactId: record.contactId,
      opportunityId: record.opportunityId,
      metadata: { portalLinkId: link.id, days: input.days },
    });
    return {
      ...link,
      sendTo: input.delivery === 'email' ? record.email : null,
      firstName: record.firstName,
      senderName: await myName(tx, ctx),
    };
  });

  if (!saved.sendTo) return { id: saved.id, emailed: false, emailFailed: false, link: saved.url };
  const result = isEmailConfigured()
    ? await sendEmail({
        to: saved.sendTo,
        fromName: `${saved.senderName} at ${ctx.tenant.name}`,
        replyTo: ctx.email,
        ...portalLinkEmail({
          business: { name: ctx.tenant.name, color: ctx.tenant.primaryColor },
          firstName: saved.firstName,
          link: saved.url,
          expiresAt: saved.expiresAt,
          timezone: ctx.tenant.timezone,
        }),
      })
    : ({ sent: false, reason: 'not_configured' } as const);
  if (!result.sent) return { id: saved.id, emailed: false, emailFailed: true, link: saved.url };
  await markPortalLinkEmailed(ctx, saved.id);
  return { id: saved.id, emailed: true, emailFailed: false, link: null };
}

/** Closes a link at once, for whoever may share the portal with that person. */
export async function revokePortalLink(ctx: TenantContext, id: string): Promise<{ id: string }> {
  requirePermission(ctx, 'portal.share');
  return withRls(ctx, async (tx) => {
    const [link] = await tx
      .select({
        id: portalLinks.id,
        contactId: portalLinks.contactId,
        opportunityId: portalLinks.opportunityId,
        revokedAt: portalLinks.revokedAt,
      })
      .from(portalLinks)
      .where(and(eq(portalLinks.tenantId, ctx.tenantId), eq(portalLinks.id, id)))
      .limit(1)
      .for('update');
    if (!link) throw new AppError('NOT_FOUND', 'That link was not found.');
    await portalRecord(tx, ctx, {
      contactId: link.contactId,
      opportunityId: link.opportunityId,
    }).catch(async (error: unknown) => {
      // A link narrowed to an opportunity since removed is still the person's to close.
      if (!link.opportunityId) throw error;
      await portalRecord(tx, ctx, { contactId: link.contactId, opportunityId: null });
    });
    if (link.revokedAt) return { id: link.id };
    await tx
      .update(portalLinks)
      .set({ revokedAt: new Date(), revokedBy: ctx.userId })
      .where(
        and(
          eq(portalLinks.tenantId, ctx.tenantId),
          eq(portalLinks.id, link.id),
          isNull(portalLinks.revokedAt),
        ),
      );
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'portal_link',
      entityId: link.id,
      context: { revoked: true, contactId: link.contactId },
    });
    return { id: link.id };
  });
}

/** Moves the merged-away person's quotes and portal links to the person kept (ADR-116). */
export async function mergeContactPortal(tx: Tx, keepId: string, dropId: string): Promise<void> {
  await tx.execute(sql`select app.merge_contact_portal(${keepId}::uuid, ${dropId}::uuid)`);
}

/**
 * Closes an erased person's portal links and clears their name, email and words from quotes,
 * inside the erasure's transaction. Amounts stay: they are the business's own records.
 */
export async function eraseContactPortal(tx: Tx, contactId: string): Promise<void> {
  await tx.execute(sql`select app.erase_contact_portal(${contactId}::uuid)`);
}
