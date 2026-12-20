import 'server-only';

import { createHash, randomUUID } from 'node:crypto';

import { and, asc, eq, gt, inArray, isNull, ne, or, sql } from 'drizzle-orm';

import {
  auditLogs,
  contacts,
  documentRequestItems,
  documentRequests,
  documentRequirements,
  documents,
  documentTypes,
  opportunities,
  opportunityItems,
  tenantMemberships,
  tenants,
  users,
} from '@/db/schema';
import { AppError } from '@/lib/errors';
import { OPEN_TENANT_STATUSES } from '@/lib/tenant/status';
import { recordSystemActivity } from '@/modules/activities/service';
import { notify, sendNoticeEmails, type PendingEmail } from '@/modules/notifications/service';
import { hashLinkToken } from '@/server/crypto';
import { adminDb } from '@/server/db/admin';
import { enforceRateLimit } from '@/server/rate-limit';
import { createUploadTicket, readObject, removeObject } from '@/server/storage';
import { refuseUnsafeUpload } from '@/server/upload-scan';

import {
  displayFileName,
  MAX_RECORD_FILE_BYTES,
  matchesRecordFile,
  RECORD_FILE_FORMATS,
  recordFileExtension,
  type DocumentStatus,
} from './formats';
import { pathAlreadyRecorded } from './storage-path';
import type { CustomerUploadFinish, CustomerUploadStart } from './schemas';

/**
 * The customer's side of a request for documents (ADR-106 §16). Customers have no account, so
 * there is no session for RLS to match: this file uses the privileged connection, and the link's
 * secret is the credential. Every function starts from the link's hash and touches only the one
 * request, person and checklist items it names; the only id taken from the caller is a checklist
 * item, checked against the request's own. The link only takes files: nothing here returns a
 * file, a file name, a staff note or a rejection reason.
 */

const GONE = 'This link is no longer valid. Ask the business that sent it for a new one.';
/** Files per link per hour, and per sender across links, so a leaked link cannot flood a record. */
const LINK_UPLOADS_PER_HOUR = 60;
const SENDER_UPLOADS_PER_HOUR = 60;

type Db = ReturnType<typeof adminDb>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
export type RequestMeta = { ip: string | null; userAgent: string | null };

/** What the customer sees of each item: never its files, notes or why it was turned down. */
export type CustomerItemState = 'needed' | 'again' | 'received' | 'accepted';
const STATE: Record<Exclude<DocumentStatus, 'waived'>, CustomerItemState> = {
  pending: 'needed',
  rejected: 'again',
  received: 'received',
  verified: 'accepted',
};

export type CustomerUploadView = {
  businessName: string;
  message: string | null;
  expiresAt: Date;
  timezone: string;
  items: {
    requirementId: string;
    name: string;
    itemTitle: string | null;
    state: CustomerItemState;
  }[];
};

/**
 * How a request is found: by its own link, or (from the client portal, ADR-116) by its id within
 * the one person the portal link names. Either way every liveness check below applies.
 */
export type RequestKey =
  | { token: string }
  | { requestId: string; tenantId: string; contactId: string; opportunityId: string | null };

function keyMatches(key: RequestKey) {
  if ('token' in key) return eq(documentRequests.tokenHash, hashLinkToken(key.token));
  return and(
    eq(documentRequests.tenantId, key.tenantId),
    eq(documentRequests.id, key.requestId),
    eq(documentRequests.contactId, key.contactId),
    // A portal link narrowed to one opportunity reaches that opportunity's requests and the
    // person's own, never another opportunity's.
    key.opportunityId
      ? or(
          isNull(documentRequests.opportunityId),
          eq(documentRequests.opportunityId, key.opportunityId),
        )
      : undefined,
  );
}

async function findRequest(db: Db | Tx, key: RequestKey, lock = false) {
  const query = db
    .select({
      id: documentRequests.id,
      tenantId: documentRequests.tenantId,
      contactId: documentRequests.contactId,
      opportunityId: documentRequests.opportunityId,
      message: documentRequests.message,
      expiresAt: documentRequests.expiresAt,
      lastUploadAt: documentRequests.lastUploadAt,
      createdBy: documentRequests.createdBy,
      firstName: contacts.firstName,
      businessName: tenants.name,
      timezone: tenants.timezone,
    })
    .from(documentRequests)
    .innerJoin(tenants, eq(tenants.id, documentRequests.tenantId))
    .innerJoin(
      contacts,
      and(
        eq(contacts.tenantId, documentRequests.tenantId),
        eq(contacts.id, documentRequests.contactId),
      ),
    )
    .leftJoin(
      opportunities,
      and(
        eq(opportunities.tenantId, documentRequests.tenantId),
        eq(opportunities.id, documentRequests.opportunityId),
      ),
    )
    .where(
      and(
        keyMatches(key),
        isNull(documentRequests.revokedAt),
        gt(documentRequests.expiresAt, sql`now()`),
        // A closed business, or one whose CRM is switched off, takes no files.
        inArray(tenants.status, [...OPEN_TENANT_STATUSES]),
        sql`'checklists' = any(${tenants.features})`,
        isNull(contacts.deletedAt),
        isNull(contacts.anonymizedAt),
        or(
          isNull(documentRequests.opportunityId),
          and(isNull(opportunities.deletedAt), eq(opportunities.status, 'open')),
        ),
      ),
    )
    .limit(1);
  const [row] = await (lock ? query.for('update', { of: documentRequests }) : query);
  return row ?? null;
}

type Found = NonNullable<Awaited<ReturnType<typeof findRequest>>>;

/** The request's checklist items still worth showing: not waived, on a live item. */
async function itemsOf(db: Db | Tx, request: Found, requirementId?: string, lock = false) {
  const query = db
    .select({
      requirementId: documentRequirements.id,
      documentTypeId: documentRequirements.documentTypeId,
      opportunityId: documentRequirements.opportunityId,
      opportunityItemId: documentRequirements.opportunityItemId,
      status: documentRequirements.status,
      name: documentTypes.name,
      itemTitle: opportunityItems.title,
    })
    .from(documentRequestItems)
    .innerJoin(
      documentRequirements,
      and(
        eq(documentRequirements.tenantId, documentRequestItems.tenantId),
        eq(documentRequirements.id, documentRequestItems.requirementId),
      ),
    )
    .innerJoin(
      documentTypes,
      and(
        eq(documentTypes.tenantId, documentRequirements.tenantId),
        eq(documentTypes.id, documentRequirements.documentTypeId),
      ),
    )
    .leftJoin(
      opportunityItems,
      and(
        eq(opportunityItems.tenantId, documentRequirements.tenantId),
        eq(opportunityItems.id, documentRequirements.opportunityItemId),
      ),
    )
    .where(
      and(
        eq(documentRequestItems.tenantId, request.tenantId),
        eq(documentRequestItems.requestId, request.id),
        // Merging people can move a requirement; it must still be this person's.
        eq(documentRequirements.contactId, request.contactId),
        ne(documentRequirements.status, 'waived'),
        or(
          isNull(documentRequirements.opportunityItemId),
          and(isNull(opportunityItems.deletedAt), ne(opportunityItems.status, 'lost')),
        ),
        requirementId ? eq(documentRequirements.id, requirementId) : undefined,
      ),
    )
    .orderBy(asc(documentTypes.position), asc(documentTypes.name));
  return lock ? query.for('update', { of: documentRequirements }) : query;
}

export async function getCustomerUploadView(token: string): Promise<CustomerUploadView | null> {
  const db = adminDb();
  const request = await findRequest(db, { token });
  if (!request) return null;
  const items = await itemsOf(db, request);
  return {
    businessName: request.businessName,
    message: request.message,
    expiresAt: request.expiresAt,
    timezone: request.timezone,
    items: items.map((item) => ({
      requirementId: item.requirementId,
      name: item.name,
      itemTitle: item.itemTitle,
      state: STATE[item.status as Exclude<DocumentStatus, 'waived'>],
    })),
  };
}

export type PortalRequestItem = CustomerUploadView['items'][number] & { requestId: string };

/**
 * The checklist items a person's live upload links ask for, for the client portal (ADR-116). It
 * shows nothing the links themselves would not: names and states, never files or notes. An item
 * asked for by two live links appears once.
 */
export async function listLiveRequestItems(scope: {
  tenantId: string;
  contactId: string;
  opportunityId: string | null;
}): Promise<PortalRequestItem[]> {
  const db = adminDb();
  const live = await db
    .select({ id: documentRequests.id })
    .from(documentRequests)
    .where(
      and(
        eq(documentRequests.tenantId, scope.tenantId),
        eq(documentRequests.contactId, scope.contactId),
        isNull(documentRequests.revokedAt),
        gt(documentRequests.expiresAt, sql`now()`),
      ),
    )
    .orderBy(asc(documentRequests.createdAt))
    .limit(20);
  const seen = new Set<string>();
  const items: PortalRequestItem[] = [];
  for (const { id } of live) {
    const request = await findRequest(db, { ...scope, requestId: id });
    if (!request) continue;
    for (const item of await itemsOf(db, request)) {
      if (seen.has(item.requirementId)) continue;
      seen.add(item.requirementId);
      items.push({
        requestId: request.id,
        requirementId: item.requirementId,
        name: item.name,
        itemTitle: item.itemTitle,
        state: STATE[item.status as Exclude<DocumentStatus, 'waived'>],
      });
    }
  }
  return items;
}

function checkFileName(fileName: string) {
  const extension = recordFileExtension(fileName);
  if (!extension) {
    throw new AppError(
      'VALIDATION',
      'Use a PDF, a photo (JPEG, PNG, WebP or HEIC) or a Word document.',
    );
  }
  return extension;
}

async function openItem(db: Db | Tx, request: Found, requirementId: string, lock = false) {
  const [item] = await itemsOf(db, request, requirementId, lock);
  if (!item) throw new AppError('NOT_FOUND', 'That document is not part of this request.');
  if (item.status === 'verified') {
    throw new AppError('VALIDATION', 'That document has already been accepted.');
  }
  return item;
}

/**
 * Step one: a one-time ticket to put the file at a path the server chose, under the business and
 * the person, exactly as staff uploads are (so unfinished ones are swept the same way).
 */
export async function startCustomerUpload(
  input: CustomerUploadStart,
  meta: RequestMeta,
): Promise<{ path: string; token: string }> {
  return startRequestUpload({ token: input.token }, input, meta);
}

/** Through the client portal (ADR-116): the portal link has been checked and names the person. */
export async function startRequestUpload(
  key: RequestKey,
  input: Omit<CustomerUploadStart, 'token'>,
  meta: RequestMeta,
): Promise<{ path: string; token: string }> {
  if (input.website) throw new AppError('VALIDATION', 'That upload could not be accepted.');
  const extension = checkFileName(input.fileName);
  if (input.sizeBytes > MAX_RECORD_FILE_BYTES) {
    throw new AppError('VALIDATION', 'Files can be up to 15 MB.');
  }
  const db = adminDb();
  const request = await findRequest(db, key);
  if (!request) throw new AppError('NOT_FOUND', GONE);
  await enforceRateLimit(
    {
      bucket: `document-request:${request.id}`,
      subject: null,
      limit: LINK_UPLOADS_PER_HOUR,
      windowSeconds: 3600,
    },
    'Too many files for now. Please try again in an hour.',
  );
  await enforceRateLimit(
    {
      bucket: 'document-request-sender',
      subject: meta.ip,
      limit: SENDER_UPLOADS_PER_HOUR,
      windowSeconds: 3600,
    },
    'Too many files for now. Please try again in an hour.',
  );
  await openItem(db, request, input.requirementId);
  return createUploadTicket(
    `${request.tenantId}/contacts/${request.contactId}/${randomUUID()}.${extension}`,
  );
}

/**
 * Step two: checks what arrived is the file it claims to be and within the limit, records it
 * against the checklist item (which waits for staff to verify it), and tells the person who sent
 * the link. Anything refused is deleted from storage.
 */
export async function finishCustomerUpload(
  input: CustomerUploadFinish,
  meta: RequestMeta,
): Promise<{ id: string }> {
  return finishRequestUpload({ token: input.token }, input, meta);
}

/** Who sent the file, for the audit row: the upload link itself, or a client portal link. */
type Via = { portalLinkId: string } | null;

export async function finishRequestUpload(
  key: RequestKey,
  input: Omit<CustomerUploadFinish, 'token'>,
  meta: RequestMeta,
  via: Via = null,
): Promise<{ id: string }> {
  const extension = checkFileName(input.fileName);
  const db = adminDb();
  const request = await findRequest(db, key);
  if (!request) throw new AppError('NOT_FOUND', GONE);
  // The path came back from the browser, so it is checked against the one we would issue.
  const expected = new RegExp(
    `^${request.tenantId}/contacts/${request.contactId}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.${extension}$`,
  );
  if (!expected.test(input.path)) {
    throw new AppError('VALIDATION', 'That upload could not be matched to a file.');
  }
  const bytes = await readObject(input.path);
  if (!bytes) throw new AppError('NOT_FOUND', 'The upload did not arrive. Try again.');
  if (
    bytes.length === 0 ||
    bytes.length > MAX_RECORD_FILE_BYTES ||
    !matchesRecordFile(extension, bytes)
  ) {
    await removeObject(input.path);
    throw new AppError(
      'VALIDATION',
      bytes.length > MAX_RECORD_FILE_BYTES
        ? 'Files can be up to 15 MB.'
        : `That file is not a valid ${RECORD_FILE_FORMATS[extension].label}.`,
    );
  }
  await refuseUnsafeUpload({
    bytes,
    type: extension,
    path: input.path,
    area: 'customer_upload',
    isRecorded: async () => {
      const [row] = await db
        .select({ id: documents.id })
        .from(documents)
        .where(eq(documents.storagePath, input.path))
        .limit(1);
      return Boolean(row);
    },
  });

  let emails: PendingEmail[] = [];
  let businessName = '';
  let created: { id: string };
  try {
    created = await db.transaction(async (tx) => {
      // Checked again inside the transaction that writes, with the request and item locked.
      const locked = await findRequest(tx, key, true);
      if (!locked) throw new AppError('NOT_FOUND', GONE);
      businessName = locked.businessName;
      const item = await openItem(tx, locked, input.requirementId, true);
      const [file] = await tx
        .insert(documents)
        .values({
          tenantId: locked.tenantId,
          contactId: locked.contactId,
          opportunityId: item.opportunityId,
          opportunityItemId: item.opportunityItemId,
          requirementId: item.requirementId,
          documentTypeId: item.documentTypeId,
          fileName: displayFileName(input.fileName),
          storagePath: input.path,
          mimeType: RECORD_FILE_FORMATS[extension].mimeType,
          sizeBytes: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
          uploadedBy: null,
          documentRequestId: locked.id,
        })
        .returning({ id: documents.id });
      if (!file) throw new AppError('INTERNAL', 'Could not save the file.');
      if (item.status !== 'received') {
        await tx
          .update(documentRequirements)
          .set({ status: 'received', updatedBy: null })
          .where(
            and(
              eq(documentRequirements.tenantId, locked.tenantId),
              eq(documentRequirements.id, item.requirementId),
            ),
          );
      }
      await tx
        .update(documentRequests)
        .set({ lastUploadAt: new Date() })
        .where(
          and(eq(documentRequests.tenantId, locked.tenantId), eq(documentRequests.id, locked.id)),
        );
      const system = { tenantId: locked.tenantId, userId: null };
      const recordOpportunityId = item.opportunityId ?? locked.opportunityId;
      await recordSystemActivity(tx, system, {
        type: 'document',
        subject: `${item.name} uploaded by the customer`.slice(0, 200),
        contactId: locked.contactId,
        opportunityId: recordOpportunityId,
        metadata: {
          documentId: file.id,
          requirementId: item.requirementId,
          documentRequestId: locked.id,
        },
      });
      await tx.insert(auditLogs).values({
        tenantId: locked.tenantId,
        actorUserId: null,
        actorType: via ? 'customer_portal' : 'customer_link',
        action: 'create',
        entityType: 'document',
        entityId: file.id,
        context: {
          documentRequestId: locked.id,
          requirementId: item.requirementId,
          contactId: locked.contactId,
          ...(via ? { portalLinkId: via.portalLinkId } : {}),
        },
        ip: meta.ip,
        userAgent: meta.userAgent?.slice(0, 300) ?? null,
      });
      // The sender hears about it while still on the team; by email for the first file only, so
      // a customer sending ten files does not mean ten emails.
      const [sender] = await tx
        .select({ userId: tenantMemberships.userId })
        .from(tenantMemberships)
        .where(
          and(
            eq(tenantMemberships.tenantId, locked.tenantId),
            eq(tenantMemberships.userId, locked.createdBy),
            eq(tenantMemberships.status, 'active'),
          ),
        )
        .limit(1);
      if (sender) {
        emails = await notify(tx, system, [
          {
            userId: sender.userId,
            type: 'document_uploaded',
            title: `${item.name} uploaded by the customer: ${locked.firstName}`,
            url: recordOpportunityId
              ? `/opportunities/${recordOpportunityId}`
              : `/contacts/${locked.contactId}`,
            email: locked.lastUploadAt === null,
          },
        ]);
      }
      return file;
    });
  } catch (error) {
    if (pathAlreadyRecorded(error)) {
      throw new AppError('CONFLICT', 'That file has already been saved.');
    }
    await removeObject(input.path);
    throw error;
  }
  // After the commit, and best effort: a failed email never undoes the upload.
  if (emails.length > 0) {
    await db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(
        inArray(
          users.id,
          emails.map((item) => item.userId),
        ),
      )
      .then((recipients) => sendNoticeEmails(businessName, emails, recipients))
      .catch(() => undefined);
  }
  return created;
}
