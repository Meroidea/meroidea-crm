import 'server-only';

import { and, eq, isNull } from 'drizzle-orm';

import { contacts, documentRequirements, documentTypes, opportunities } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { assertCanAccess } from '@/lib/permissions/scope';
import { contactRecord } from '@/modules/contacts/access';
import { requirePermission, type TenantContext } from '@/server/context';
import type { Tx } from '@/server/db/with-rls';

/**
 * Who may see a record's documents (docs/permissions.md): documents.view, plus the record
 * itself within the person's own scope. An opportunity's documents follow the opportunity; a
 * person's own (contact-level) documents follow the person, or any opportunity of theirs the
 * viewer can see. Outside scope is NOT_FOUND, never FORBIDDEN.
 */

export type VisibleRecord = { contactId: string; opportunityId: string | null };

export async function assertOpportunityVisible(
  tx: Tx,
  ctx: TenantContext,
  opportunityId: string,
): Promise<VisibleRecord> {
  requirePermission(ctx, 'opportunities.view');
  const [row] = await tx
    .select({ contactId: opportunities.contactId, ownerUserId: opportunities.ownerUserId })
    .from(opportunities)
    .where(
      and(
        eq(opportunities.tenantId, ctx.tenantId),
        eq(opportunities.id, opportunityId),
        isNull(opportunities.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw new AppError('NOT_FOUND', 'That record was not found.');
  assertCanAccess(ctx, 'opportunities.view', row);
  return { contactId: row.contactId, opportunityId };
}

export async function assertContactVisible(
  tx: Tx,
  ctx: TenantContext,
  contactId: string,
): Promise<VisibleRecord> {
  requirePermission(ctx, 'contacts.view');
  const [row] = await tx
    .select({
      ownerUserId: contacts.ownerUserId,
      originatorUserId: contacts.originatorUserId,
      handoverToUserId: contacts.handoverToUserId,
    })
    .from(contacts)
    .where(
      and(
        eq(contacts.tenantId, ctx.tenantId),
        eq(contacts.id, contactId),
        isNull(contacts.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw new AppError('NOT_FOUND', 'That record was not found.');
  assertCanAccess(ctx, 'contacts.view', contactRecord(row));
  return { contactId, opportunityId: null };
}

/**
 * Checks the record a file or requirement belongs to. `via` is the opportunity a contact-level
 * item was reached from; it counts only when it is that same person's opportunity.
 */
export async function assertBelongsVisible(
  tx: Tx,
  ctx: TenantContext,
  owner: { contactId: string; opportunityId: string | null },
  via: string | null,
): Promise<VisibleRecord> {
  if (owner.opportunityId) return assertOpportunityVisible(tx, ctx, owner.opportunityId);
  if (via) {
    const seen = await assertOpportunityVisible(tx, ctx, via);
    if (seen.contactId !== owner.contactId) {
      throw new AppError('NOT_FOUND', 'That record was not found.');
    }
    return seen;
  }
  return assertContactVisible(tx, ctx, owner.contactId);
}

/** A requirement with what the checks and messages need, after its record's scope check. */
export async function loadRequirement(tx: Tx, ctx: TenantContext, id: string, via: string | null) {
  const [row] = await tx
    .select({
      id: documentRequirements.id,
      contactId: documentRequirements.contactId,
      opportunityId: documentRequirements.opportunityId,
      opportunityItemId: documentRequirements.opportunityItemId,
      documentTypeId: documentRequirements.documentTypeId,
      status: documentRequirements.status,
      expiresOn: documentRequirements.expiresOn,
      dueDate: documentRequirements.dueDate,
      notes: documentRequirements.notes,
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
    .where(and(eq(documentRequirements.tenantId, ctx.tenantId), eq(documentRequirements.id, id)))
    .limit(1)
    .for('update', { of: documentRequirements });
  if (!row) throw new AppError('NOT_FOUND', 'That document was not found.');
  const seen = await assertBelongsVisible(tx, ctx, row, via);
  return { ...row, seenFromOpportunityId: seen.opportunityId };
}
