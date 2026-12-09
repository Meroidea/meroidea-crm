import 'server-only';

import { and, eq, inArray, isNull } from 'drizzle-orm';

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
  /** Shown once to the sender when it was not emailed; never stored. */
  link: string | null;
};

/**
 * Sends a link for some of a record's open checklist items (pending or rejected). From an
 * opportunity it may ask for that opportunity's and its person's documents; from a person's page,
 * their own. Staff can already upload these files themselves, so a link they hold gives them
 * nothing new: it is emailed when asked and possible, and otherwise shown to pass on.
 */
export async function createDocumentRequest(
  ctx: TenantContext,
  input: CreateDocumentRequestInput,
): Promise<SentRequest> {
  requirePermission(ctx, 'documents.upload');
  if ((input.opportunityId === null) === (input.contactId === null)) {
    throw new AppError('VALIDATION', 'Choose one record.');
  }
  return withRls(ctx, async (tx) => {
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
    const sendByEmail = input.delivery === 'email' && email !== null && isEmailConfigured();
    const [created] = await tx
      .insert(documentRequests)
      .values({
        tenantId: ctx.tenantId,
        contactId: record.contactId,
        opportunityId: record.opportunityId,
        tokenHash: hash,
        expiresAt,
        message: input.message,
        emailed: sendByEmail,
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
    await audit(tx, ctx, {
      action: 'create',
      entityType: 'document_request',
      entityId: created.id,
      context: {
        contactId: record.contactId,
        requirementIds: input.requirementIds,
        delivery: sendByEmail ? 'email' : 'link',
        days: input.days,
      },
    });

    if (!sendByEmail) return { id: created.id, emailed: false, link: requestLink(token) };
    // Sent as the last step of the transaction, so a link is never emailed for a request that
    // was not saved. If sending fails the request is still useful: the link is shown instead,
    // and the saved row says it was not emailed.
    const result = await sendEmail({
      to: email!,
      fromName: `${await myName(tx, ctx)} at ${ctx.tenant.name}`,
      replyTo: ctx.email,
      ...documentRequestEmail({
        business: { name: ctx.tenant.name, color: ctx.tenant.primaryColor },
        firstName: person.firstName,
        count: names.length,
        message: input.message,
        link: requestLink(token),
        expiresAt,
        timezone: ctx.tenant.timezone,
      }),
    });
    if (result.sent) return { id: created.id, emailed: true, link: null };
    throw new EmailNotSent(created.id, requestLink(token));
  }).catch(async (error: unknown) => {
    if (!(error instanceof EmailNotSent)) throw error;
    // The transaction above rolled back; save the request again as one to pass on by hand.
    return createDocumentRequest(ctx, { ...input, delivery: 'link' });
  });
}

class EmailNotSent extends Error {
  constructor(
    readonly requestId: string,
    readonly link: string,
  ) {
    super('email not sent');
  }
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
