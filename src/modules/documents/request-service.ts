import 'server-only';

import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import {
  contacts,
  documentRequestItems,
  documentRequests,
  documentRequirements,
  documentTypes,
  opportunities,
  users,
} from '@/db/schema';
import { AppError } from '@/lib/errors';
import { recordSystemActivity } from '@/modules/activities/service';
import { audit } from '@/server/audit';
import { createLinkToken } from '@/server/crypto';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';
import { isEmailConfigured, sendEmail } from '@/server/email';
import { serverEnv } from '@/server/env';

import { assertBelongsVisible, assertContactVisible, assertOpportunityVisible } from './access';
import { documentRequestEmail } from './emails';
import type { CreateDocumentRequestInput, RevokeDocumentRequestInput } from './schemas';

/**
 * Asking a customer for documents through a link (ADR-106 §16). The link is the customer's only
 * credential and only ever takes files; see ./public.ts for their side.
 */

const DAY = 86_400_000;
export const requestLink = (token: string) => `${serverEnv().APP_URL}/upload/${token}`;

async function myName(tx: Tx, ctx: TenantContext): Promise<string> {
  const [me] = await tx
    .select({ fullName: users.fullName })
    .from(users)
    .where(eq(users.id, ctx.userId))
    .limit(1);
  return me?.fullName || ctx.email;
}

export type SentRequest = {
  id: string;
  emailed: boolean;
  /** True when an email was asked for and could not be sent; the link is then shown instead. */
  emailFailed: boolean;
  /** Shown once to the sender when it was not emailed; never stored. */
  link: string | null;
};

/**
 * Sends a link for some of a record's open checklist items (pending or rejected). From an
 * opportunity it may ask for that opportunity's and its person's documents; from a person's page,
 * their own. Staff can already upload these files themselves, so a link they hold gives them
 * nothing new: it is emailed when asked and possible, and otherwise shown to pass on.
 *
 * The request is committed before any email goes out. Sending inside the transaction would hold
 * row locks for as long as the mail service takes, and a timeout after the mail was delivered
 * would roll the request back and leave the customer holding a dead link. The row is marked
 * emailed only once sending succeeded.
 */
export async function createDocumentRequest(
  ctx: TenantContext,
  input: CreateDocumentRequestInput,
): Promise<SentRequest> {
  requirePermission(ctx, 'documents.upload');
  if ((input.opportunityId === null) === (input.contactId === null)) {
    throw new AppError('VALIDATION', 'Choose one record.');
  }
  const saved = await withRls(ctx, async (tx) => {
    const record = input.opportunityId
      ? await assertOpportunityVisible(tx, ctx, input.opportunityId)
      : await assertContactVisible(tx, ctx, input.contactId!);
    if (record.opportunityId) {
      const [opportunity] = await tx
        .select({ status: opportunities.status })
        .from(opportunities)
        .where(
          and(eq(opportunities.tenantId, ctx.tenantId), eq(opportunities.id, record.opportunityId)),
        )
        .limit(1);
      if (opportunity?.status !== 'open') {
        throw new AppError('VALIDATION', 'Documents can only be requested while it is open.');
      }
    }
    const [person] = await tx
      .select({
        firstName: contacts.firstName,
        email: contacts.email,
        anonymizedAt: contacts.anonymizedAt,
      })
      .from(contacts)
      .where(and(eq(contacts.tenantId, ctx.tenantId), eq(contacts.id, record.contactId)))
      .limit(1);
    if (!person || person.anonymizedAt)
      throw new AppError('NOT_FOUND', 'That record was not found.');
    const email = person.email?.trim() || null;
    if (input.delivery === 'email' && !email) {
      throw new AppError(
        'VALIDATION',
        'This person has no email address. Choose to copy the link instead.',
        { delivery: ['No email address'] },
      );
    }

    const asked = await tx
      .select({
        id: documentRequirements.id,
        contactId: documentRequirements.contactId,
        opportunityId: documentRequirements.opportunityId,
        status: documentRequirements.status,
        typeName: documentTypes.name,
      })
      .from(documentRequirements)
      .innerJoin(
        documentTypes,
        and(
          eq(documentTypes.tenantId, documentRequirements.tenantId),
          eq(documentTypes.id, documentRequirements.documentTypeId),
        ),
      )
      .where(
        and(
          eq(documentRequirements.tenantId, ctx.tenantId),
          inArray(documentRequirements.id, input.requirementIds),
        ),
      );
    const fits = (row: (typeof asked)[number]) =>
      row.contactId === record.contactId &&
      (row.opportunityId === null || row.opportunityId === record.opportunityId) &&
      (row.status === 'pending' || row.status === 'rejected');
    if (asked.length !== input.requirementIds.length || !asked.every(fits)) {
      throw new AppError(
        'VALIDATION',
        'Only documents on this checklist that are still needed can be requested.',
        { requirementIds: ['Choose documents that are still needed'] },
      );
    }

    const { token, hash } = createLinkToken();
    const expiresAt = new Date(Date.now() + input.days * DAY);
    const [created] = await tx
      .insert(documentRequests)
      .values({
        tenantId: ctx.tenantId,
        contactId: record.contactId,
        opportunityId: record.opportunityId,
        tokenHash: hash,
        expiresAt,
        message: input.message,
        emailed: false,
        createdBy: ctx.userId,
      })
      .returning({ id: documentRequests.id });
    if (!created) throw new AppError('INTERNAL', 'Could not create the request.');
    await tx.insert(documentRequestItems).values(
      asked.map((row) => ({
        tenantId: ctx.tenantId,
        requestId: created.id,
        requirementId: row.id,
      })),
    );
    const names = asked.map((row) => row.typeName);
    await recordSystemActivity(tx, ctx, {
      type: 'document',
      subject: `Documents requested from the customer: ${names.join(', ')}`.slice(0, 200),
      contactId: record.contactId,
      opportunityId: record.opportunityId,
      metadata: { documentRequestId: created.id, requirementIds: input.requirementIds },
    });
    // `delivery` is what was asked for; `document_requests.emailed` records whether it was sent.
    await audit(tx, ctx, {
      action: 'create',
      entityType: 'document_request',
      entityId: created.id,
      context: {
        contactId: record.contactId,
        requirementIds: input.requirementIds,
        delivery: input.delivery,
        days: input.days,
      },
    });
    return {
      id: created.id,
      link: requestLink(token),
      expiresAt,
      count: names.length,
      sendTo: input.delivery === 'email' ? email : null,
      firstName: person.firstName,
      senderName: await myName(tx, ctx),
    };
  });

  if (!saved.sendTo) {
    return { id: saved.id, emailed: false, emailFailed: false, link: saved.link };
  }
  const result = isEmailConfigured()
    ? await sendEmail({
        to: saved.sendTo,
        fromName: `${saved.senderName} at ${ctx.tenant.name}`,
        replyTo: ctx.email,
        ...documentRequestEmail({
          business: { name: ctx.tenant.name, color: ctx.tenant.primaryColor },
          firstName: saved.firstName,
          count: saved.count,
          message: input.message,
          link: saved.link,
          expiresAt: saved.expiresAt,
          timezone: ctx.tenant.timezone,
        }),
      })
    : ({ sent: false, reason: 'not_configured' } as const);
  if (!result.sent) {
    return { id: saved.id, emailed: false, emailFailed: true, link: saved.link };
  }
  // The email is out; if recording that fails, the link still works and the sender is told it
  // was sent, which is true. The flag only drives what the checklist shows.
  await withRls(ctx, (tx) =>
    tx.execute(sql`select app.mark_document_request_emailed(${saved.id}::uuid)`),
  ).catch((error: unknown) => {
    console.error('[documents] request email not recorded', {
      name: error instanceof Error ? error.name : typeof error,
    });
  });
  return { id: saved.id, emailed: true, emailFailed: false, link: null };
}

/** Closes a link at once. Files already sent through it stay. */
export async function revokeDocumentRequest(
  ctx: TenantContext,
  input: RevokeDocumentRequestInput,
): Promise<{ id: string }> {
  requirePermission(ctx, 'documents.upload');
  return withRls(ctx, async (tx) => {
    const [request] = await tx
      .select({
        id: documentRequests.id,
        contactId: documentRequests.contactId,
        opportunityId: documentRequests.opportunityId,
        revokedAt: documentRequests.revokedAt,
      })
      .from(documentRequests)
      .where(and(eq(documentRequests.tenantId, ctx.tenantId), eq(documentRequests.id, input.id)))
      .limit(1)
      .for('update');
    if (!request) throw new AppError('NOT_FOUND', 'That request was not found.');
    await assertBelongsVisible(tx, ctx, request, input.viaOpportunityId);
    if (request.revokedAt) return { id: request.id };
    await tx
      .update(documentRequests)
      .set({ revokedAt: new Date(), revokedBy: ctx.userId })
      .where(
        and(
          eq(documentRequests.tenantId, ctx.tenantId),
          eq(documentRequests.id, request.id),
          isNull(documentRequests.revokedAt),
        ),
      );
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'document_request',
      entityId: request.id,
      changes: { revoked: [false, true] },
    });
    return { id: request.id };
  });
}
