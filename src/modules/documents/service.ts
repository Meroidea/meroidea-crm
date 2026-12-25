import 'server-only';

import { createHash, randomUUID } from 'node:crypto';

import { and, eq, inArray, isNull, max, ne, sql } from 'drizzle-orm';

import {
  documentRequirements,
  documents,
  documentTypes,
  opportunityItems,
  pipelineStageDocuments,
  pipelines,
} from '@/db/schema';
import { AppError } from '@/lib/errors';
import { recordSystemActivity } from '@/modules/activities/service';
import { audit } from '@/server/audit';
import { hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';
import { createDownloadUrl, createUploadTicket, readObject, removeObject } from '@/server/storage';
import { refuseUnsafeUpload } from '@/server/upload-scan';

import {
  assertBelongsVisible,
  assertContactVisible,
  assertOpportunityVisible,
  loadRequirement,
  type VisibleRecord,
} from './access';
import {
  type DocumentStatus,
  displayFileName,
  MAX_RECORD_FILE_BYTES,
  matchesRecordFile,
  RECORD_FILE_FORMATS,
  recordFileExtension,
} from './formats';
import { pathAlreadyRecorded } from './storage-path';
import type {
  AddRequirementInput,
  DecideRequirementInput,
  DocumentRef,
  DocumentTypeFields,
  FinishUploadInput,
  StartUploadInput,
  UpdateDocumentTypeInput,
  UpdateRequirementInput,
} from './schemas';

/* ----------------------------------------------------------------------------------------- */
/* Document types (Settings)                                                                  */
/* ----------------------------------------------------------------------------------------- */

async function assertSalesPipeline(tx: Tx, ctx: TenantContext, pipelineId: string | null) {
  if (!pipelineId) return;
  const [row] = await tx
    .select({ id: pipelines.id })
    .from(pipelines)
    .where(
      and(
        eq(pipelines.tenantId, ctx.tenantId),
        eq(pipelines.id, pipelineId),
        eq(pipelines.objectType, 'opportunity'),
      ),
    )
    .limit(1);
  if (!row) {
    throw new AppError('VALIDATION', 'That pipeline was not found.', {
      pipelineId: ['Choose a pipeline'],
    });
  }
}

async function assertNameFree(tx: Tx, ctx: TenantContext, name: string, exceptId?: string) {
  const [taken] = await tx
    .select({ id: documentTypes.id })
    .from(documentTypes)
    .where(
      and(
        eq(documentTypes.tenantId, ctx.tenantId),
        sql`lower(${documentTypes.name}) = lower(${name})`,
        exceptId ? ne(documentTypes.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  if (taken) {
    throw new AppError('DUPLICATE', 'There is already a document type with that name.', {
      name: ['Choose another name'],
    });
  }
}

export async function addDocumentType(
  ctx: TenantContext,
  input: DocumentTypeFields,
): Promise<{ id: string }> {
  requirePermission(ctx, 'settings.manage');
  return withRls(ctx, async (tx) => {
    await assertSalesPipeline(tx, ctx, input.pipelineId);
    await assertNameFree(tx, ctx, input.name);
    const [last] = await tx
      .select({ position: max(documentTypes.position) })
      .from(documentTypes)
      .where(eq(documentTypes.tenantId, ctx.tenantId));
    const [created] = await tx
      .insert(documentTypes)
      .values({
        tenantId: ctx.tenantId,
        ...input,
        position: (last?.position ?? -1) + 1,
      })
      .returning({ id: documentTypes.id });
    if (!created) throw new AppError('INTERNAL', 'Could not save the document type.');
    await audit(tx, ctx, {
      action: 'create',
      entityType: 'document_type',
      entityId: created.id,
      context: { name: input.name, level: input.level, required: input.isRequired },
    });
    return created;
  });
}

/**
 * Changes a type. Its level is fixed once a checklist uses it: requirements already made at the
 * old level would no longer match it.
 */
export async function updateDocumentType(
  ctx: TenantContext,
  input: UpdateDocumentTypeInput,
): Promise<{ id: string }> {
  requirePermission(ctx, 'settings.manage');
  return withRls(ctx, async (tx) => {
    const [current] = await tx
      .select()
      .from(documentTypes)
      .where(and(eq(documentTypes.tenantId, ctx.tenantId), eq(documentTypes.id, input.id)))
      .limit(1)
      .for('update');
    if (!current) throw new AppError('NOT_FOUND', 'That document type was not found.');
    await assertSalesPipeline(tx, ctx, input.pipelineId);
    await assertNameFree(tx, ctx, input.name, input.id);
    if (input.level !== current.level) {
      const [used] = await tx
        .select({ id: documentRequirements.id })
        .from(documentRequirements)
        .where(
          and(
            eq(documentRequirements.tenantId, ctx.tenantId),
            eq(documentRequirements.documentTypeId, input.id),
          ),
        )
        .limit(1);
      if (used) {
        throw new AppError(
          'CONFLICT',
          'This type is already on checklists, so where it belongs can’t change. Add a new type instead.',
          { level: ['Already in use'] },
        );
      }
    }
    const { id, ...fields } = input;
    await tx
      .update(documentTypes)
      .set(fields)
      .where(and(eq(documentTypes.tenantId, ctx.tenantId), eq(documentTypes.id, id)));
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'document_type',
      entityId: id,
      changes: Object.fromEntries(
        (Object.keys(fields) as (keyof typeof fields)[])
          .filter((key) => fields[key] !== current[key])
          .map((key) => [key, [current[key], fields[key]]]),
      ),
    });
    return { id };
  });
}

/* ----------------------------------------------------------------------------------------- */
/* Checklists                                                                                 */
/* ----------------------------------------------------------------------------------------- */

/**
 * Adds the required documents an opportunity, its person and its items still lack (docs/
 * database.md §10). Opening an opportunity and adding an item call this in their own
 * transaction, whatever the person's document permissions: the rows it adds are empty.
 */
export async function ensureChecklist(tx: Tx, opportunityId: string): Promise<number> {
  const rows = (await tx.execute(
    sql`select app.ensure_document_checklist(${opportunityId}::uuid) as added`,
  )) as unknown as { added: number }[];
  return rows[0]?.added ?? 0;
}

/** "Add required documents": for opportunities opened before a type was made required. */
export async function syncChecklist(
  ctx: TenantContext,
  input: { opportunityId: string },
): Promise<{ added: number }> {
  requirePermission(ctx, 'documents.upload');
  return withRls(ctx, async (tx) => {
    await assertOpportunityVisible(tx, ctx, input.opportunityId);
    const added = await ensureChecklist(tx, input.opportunityId);
    if (added > 0) {
      await audit(tx, ctx, {
        action: 'create',
        entityType: 'document_requirement',
        entityId: null,
        context: { opportunityId: input.opportunityId, addedRequired: added },
      });
    }
    return { added };
  });
}

/** Puts one more document on a checklist, required by its type or not. */
export async function addRequirement(
  ctx: TenantContext,
  input: AddRequirementInput,
): Promise<{ id: string }> {
  requirePermission(ctx, 'documents.upload');
  return withRls(ctx, async (tx) => {
    const [type] = await tx
      .select({ id: documentTypes.id, level: documentTypes.level, name: documentTypes.name })
      .from(documentTypes)
      .where(
        and(
          eq(documentTypes.tenantId, ctx.tenantId),
          eq(documentTypes.id, input.documentTypeId),
          eq(documentTypes.isActive, true),
        ),
      )
      .limit(1);
    if (!type) {
      throw new AppError('VALIDATION', 'Choose a document type.', {
        documentTypeId: ['Not found'],
      });
    }

    let record: { contactId: string; opportunityId: string | null; itemId: string | null };
    if (type.level === 'item') {
      if (!input.opportunityItemId) {
        throw new AppError(
          'VALIDATION',
          `Choose which ${ctx.tenant.labels.opportunityItem.singular.toLowerCase()} it is for.`,
        );
      }
      const [item] = await tx
        .select({ opportunityId: opportunityItems.opportunityId })
        .from(opportunityItems)
        .where(
          and(
            eq(opportunityItems.tenantId, ctx.tenantId),
            eq(opportunityItems.id, input.opportunityItemId),
            isNull(opportunityItems.deletedAt),
          ),
        )
        .limit(1);
      if (!item) throw new AppError('NOT_FOUND', 'That record was not found.');
      const seen = await assertOpportunityVisible(tx, ctx, item.opportunityId);
      record = { ...seen, itemId: input.opportunityItemId };
    } else if (type.level === 'opportunity') {
      const opportunityId = input.opportunityId ?? input.viaOpportunityId;
      if (!opportunityId) throw new AppError('VALIDATION', 'Choose the record it is for.');
      record = { ...(await assertOpportunityVisible(tx, ctx, opportunityId)), itemId: null };
    } else {
      const seen = await visibleTarget(tx, ctx, {
        contactId: input.contactId,
        opportunityId: input.opportunityId ?? input.viaOpportunityId,
      });
      record = { contactId: seen.contactId, opportunityId: null, itemId: null };
    }

    const [created] = await tx
      .insert(documentRequirements)
      .values({
        tenantId: ctx.tenantId,
        documentTypeId: type.id,
        contactId: record.contactId,
        opportunityId: record.opportunityId,
        opportunityItemId: record.itemId,
        createdBy: ctx.userId,
        updatedBy: ctx.userId,
      })
      .onConflictDoNothing()
      .returning({ id: documentRequirements.id });
    if (!created) throw new AppError('CONFLICT', `${type.name} is already on the checklist.`);
    await audit(tx, ctx, {
      action: 'create',
      entityType: 'document_requirement',
      entityId: created.id,
      context: {
        documentTypeId: type.id,
        contactId: record.contactId,
        opportunityId: record.opportunityId,
      },
    });
    return created;
  });
}

async function visibleTarget(
  tx: Tx,
  ctx: TenantContext,
  target: { contactId: string | null; opportunityId: string | null },
): Promise<VisibleRecord> {
  if (target.opportunityId) return assertOpportunityVisible(tx, ctx, target.opportunityId);
  if (target.contactId) return assertContactVisible(tx, ctx, target.contactId);
  throw new AppError('VALIDATION', 'Choose the record it is for.');
}

/** Expiry, due date and notes. What they say is personal data, so only field names are audited. */
export async function updateRequirement(
  ctx: TenantContext,
  input: UpdateRequirementInput,
): Promise<{ id: string }> {
  requirePermission(ctx, 'documents.upload');
  return withRls(ctx, async (tx) => {
    const current = await loadRequirement(tx, ctx, input.id, input.viaOpportunityId);
    const next = { expiresOn: input.expiresOn, dueDate: input.dueDate, notes: input.notes };
    const changed = (Object.keys(next) as (keyof typeof next)[]).filter(
      (key) => next[key] !== current[key],
    );
    if (changed.length === 0) return { id: current.id };
    await tx
      .update(documentRequirements)
      .set({ ...next, updatedBy: ctx.userId })
      .where(
        and(
          eq(documentRequirements.tenantId, ctx.tenantId),
          eq(documentRequirements.id, current.id),
        ),
      );
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'document_requirement',
      entityId: current.id,
      context: { fields: changed },
    });
    return { id: current.id };
  });
}

const DECISION_WORDS = {
  verified: 'verified',
  rejected: 'rejected',
  waived: 'waived',
  pending: 'reopened',
} as const;

/**
 * Verify, reject (with a reason) or waive a document, or reopen a decision. Needs
 * documents.verify; the database checks that again and records who decided and when.
 */
export async function decideRequirement(
  ctx: TenantContext,
  input: DecideRequirementInput,
): Promise<{ id: string }> {
  requirePermission(ctx, 'documents.verify');
  // Also in the schema; repeated here for callers that skip it, such as MeroAI's tools.
  if (input.status === 'rejected' && !input.reason?.trim()) {
    throw new AppError('VALIDATION', 'Say why it was rejected.', {
      reason: ['Say why, so they know what to fix'],
    });
  }
  return withRls(ctx, async (tx) => {
    const current = await loadRequirement(tx, ctx, input.id, input.viaOpportunityId);
    if (current.status === input.status) return { id: current.id };
    if (input.status === 'verified') {
      const [file] = await tx
        .select({ id: documents.id })
        .from(documents)
        .where(
          and(
            eq(documents.tenantId, ctx.tenantId),
            eq(documents.requirementId, current.id),
            isNull(documents.deletedAt),
          ),
        )
        .limit(1);
      if (!file) throw new AppError('CONFLICT', 'Upload the file before verifying it.');
    }
    await tx
      .update(documentRequirements)
      .set({
        status: input.status,
        rejectionReason: input.status === 'rejected' ? input.reason : null,
        updatedBy: ctx.userId,
      })
      .where(
        and(
          eq(documentRequirements.tenantId, ctx.tenantId),
          eq(documentRequirements.id, current.id),
        ),
      );
    await recordSystemActivity(tx, ctx, {
      type: 'document',
      subject: `${current.typeName} ${DECISION_WORDS[input.status]}`.slice(0, 200),
      contactId: current.contactId,
      opportunityId: current.opportunityId ?? current.seenFromOpportunityId,
      metadata: { requirementId: current.id, status: input.status },
    });
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'document_requirement',
      entityId: current.id,
      changes: { status: [current.status, input.status] },
    });
    return { id: current.id };
  });
}

/* ----------------------------------------------------------------------------------------- */
/* Files                                                                                      */
/* ----------------------------------------------------------------------------------------- */

type UploadTarget = {
  contactId: string;
  opportunityId: string | null;
  itemId: string | null;
  requirementId: string | null;
  documentTypeId: string | null;
  typeName: string | null;
  status: string | null;
  seenFromOpportunityId: string | null;
};

async function resolveUploadTarget(
  tx: Tx,
  ctx: TenantContext,
  input: Pick<
    StartUploadInput,
    'requirementId' | 'contactId' | 'opportunityId' | 'viaOpportunityId'
  >,
): Promise<UploadTarget> {
  if (input.requirementId) {
    const requirement = await loadRequirement(tx, ctx, input.requirementId, input.viaOpportunityId);
    return {
      contactId: requirement.contactId,
      opportunityId: requirement.opportunityId,
      itemId: requirement.opportunityItemId,
      requirementId: requirement.id,
      documentTypeId: requirement.documentTypeId,
      typeName: requirement.typeName,
      status: requirement.status,
      seenFromOpportunityId: requirement.seenFromOpportunityId,
    };
  }
  const seen = await visibleTarget(tx, ctx, {
    contactId: input.contactId,
    opportunityId: input.opportunityId,
  });
  return {
    ...seen,
    itemId: null,
    requirementId: null,
    documentTypeId: null,
    typeName: null,
    status: null,
    seenFromOpportunityId: seen.opportunityId,
  };
}

function checkFileName(fileName: string) {
  const extension = recordFileExtension(fileName);
  if (!extension) {
    throw new AppError(
      'VALIDATION',
      'Use a PDF, a photo (JPEG, PNG, WebP or HEIC) or a Word document.',
      {
        file: ['That kind of file can’t be added'],
      },
    );
  }
  return extension;
}

/**
 * Step one of an upload: a one-time ticket to put the file at a path the server chose, under
 * the business and the person (`{tenant}/contacts/{contact}/{uuid}.{ext}`). The browser sends
 * the bytes straight to private storage.
 */
export async function startDocumentUpload(
  ctx: TenantContext,
  input: StartUploadInput,
): Promise<{ path: string; token: string }> {
  requirePermission(ctx, 'documents.upload');
  const extension = checkFileName(input.fileName);
  if (input.sizeBytes > MAX_RECORD_FILE_BYTES) {
    throw new AppError('VALIDATION', 'Files can be up to 15 MB.', { file: ['Too large'] });
  }
  const target = await withRls(ctx, (tx) => resolveUploadTarget(tx, ctx, input));
  return createUploadTicket(
    `${ctx.tenantId}/contacts/${target.contactId}/${randomUUID()}.${extension}`,
  );
}

/**
 * Step two: checks what arrived is the file it claims to be and within the limit, records it,
 * and moves its requirement to "received" (a new file is checked again, even after a decision).
 * Anything refused is deleted from storage.
 */
export async function finishDocumentUpload(
  ctx: TenantContext,
  input: FinishUploadInput,
): Promise<{ id: string }> {
  requirePermission(ctx, 'documents.upload');
  const extension = checkFileName(input.fileName);
  const target = await withRls(ctx, (tx) => resolveUploadTarget(tx, ctx, input));
  // The path came back from the browser, so it is checked against the one we would issue.
  const expected = new RegExp(
    `^${ctx.tenantId}/contacts/${target.contactId}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.${extension}$`,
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
    area: 'document',
    ctx,
    // A finish step sent again for a file already saved must never delete that file.
    isRecorded: () =>
      withRls(ctx, async (tx) => {
        const [row] = await tx
          .select({ id: documents.id })
          .from(documents)
          .where(and(eq(documents.tenantId, ctx.tenantId), eq(documents.storagePath, input.path)))
          .limit(1);
        return Boolean(row);
      }),
  });

  try {
    return await withRls(ctx, async (tx) => {
      // Checked again inside the transaction that writes, with the requirement locked.
      const locked = await resolveUploadTarget(tx, ctx, input);
      const [created] = await tx
        .insert(documents)
        .values({
          tenantId: ctx.tenantId,
          contactId: locked.contactId,
          opportunityId: locked.opportunityId,
          opportunityItemId: locked.itemId,
          requirementId: locked.requirementId,
          documentTypeId: locked.documentTypeId,
          fileName: displayFileName(input.fileName),
          storagePath: input.path,
          mimeType: RECORD_FILE_FORMATS[extension].mimeType,
          sizeBytes: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
          uploadedBy: ctx.userId,
        })
        .returning({ id: documents.id });
      if (!created) throw new AppError('INTERNAL', 'Could not save the file.');
      if (locked.requirementId && locked.status !== 'received') {
        await tx
          .update(documentRequirements)
          .set({ status: 'received', updatedBy: ctx.userId })
          .where(
            and(
              eq(documentRequirements.tenantId, ctx.tenantId),
              eq(documentRequirements.id, locked.requirementId),
            ),
          );
      }
      await recordSystemActivity(tx, ctx, {
        type: 'document',
        subject: `${locked.typeName ?? 'A file'} uploaded`.slice(0, 200),
        contactId: locked.contactId,
        opportunityId: locked.opportunityId ?? locked.seenFromOpportunityId,
        metadata: { documentId: created.id, requirementId: locked.requirementId },
      });
      await audit(tx, ctx, {
        action: 'create',
        entityType: 'document',
        entityId: created.id,
        context: { requirementId: locked.requirementId, contactId: locked.contactId },
      });
      return created;
    });
  } catch (error) {
    if (pathAlreadyRecorded(error)) {
      throw new AppError('CONFLICT', 'That file has already been saved.');
    }
    await removeObject(input.path);
    throw error;
  }
}

async function loadFile(tx: Tx, ctx: TenantContext, ref: DocumentRef) {
  const [file] = await tx
    .select({
      id: documents.id,
      contactId: documents.contactId,
      opportunityId: documents.opportunityId,
      requirementId: documents.requirementId,
      fileName: documents.fileName,
      storagePath: documents.storagePath,
      // A loose file has no type to say otherwise, so it is treated as sensitive.
      isSensitive: sql<boolean>`coalesce(${documentTypes.isSensitive}, true)`,
    })
    .from(documents)
    .leftJoin(
      documentTypes,
      and(
        eq(documentTypes.tenantId, documents.tenantId),
        eq(documentTypes.id, documents.documentTypeId),
      ),
    )
    .where(
      and(
        eq(documents.tenantId, ctx.tenantId),
        eq(documents.id, ref.id),
        isNull(documents.deletedAt),
      ),
    )
    .limit(1);
  if (!file) throw new AppError('NOT_FOUND', 'That file was not found.');
  await assertBelongsVisible(tx, ctx, file, ref.viaOpportunityId);
  return file;
}

/** A one-minute download link. Every download is audited; sensitive types need documents.download. */
export async function getDocumentDownloadUrl(
  ctx: TenantContext,
  ref: DocumentRef,
): Promise<{ url: string }> {
  requirePermission(ctx, 'documents.view');
  const file = await withRls(ctx, async (tx) => {
    const found = await loadFile(tx, ctx, ref);
    if (found.isSensitive) requirePermission(ctx, 'documents.download');
    await audit(tx, ctx, {
      action: 'download',
      entityType: 'document',
      entityId: found.id,
      context: { contactId: found.contactId, requirementId: found.requirementId },
    });
    return found;
  });
  return { url: await createDownloadUrl(file.storagePath, file.fileName) };
}

/**
 * Takes a file out (soft delete; the stored file is kept). A requirement left without files goes
 * back to pending; a verified one can only be reopened by someone who verifies documents.
 */
export async function removeDocument(
  ctx: TenantContext,
  ref: DocumentRef,
): Promise<{ id: string }> {
  requirePermission(ctx, 'documents.delete');
  return withRls(ctx, async (tx) => {
    const file = await loadFile(tx, ctx, ref);
    let requirement: Awaited<ReturnType<typeof loadRequirement>> | null = null;
    let lastFile = false;
    if (file.requirementId) {
      requirement = await loadRequirement(tx, ctx, file.requirementId, ref.viaOpportunityId);
      const [other] = await tx
        .select({ id: documents.id })
        .from(documents)
        .where(
          and(
            eq(documents.tenantId, ctx.tenantId),
            eq(documents.requirementId, file.requirementId),
            isNull(documents.deletedAt),
            ne(documents.id, file.id),
          ),
        )
        .limit(1);
      lastFile = !other;
      if (
        lastFile &&
        requirement.status === 'verified' &&
        !hasPermission(ctx, 'documents.verify')
      ) {
        throw new AppError(
          'CONFLICT',
          'This is the verified file. Ask someone who verifies documents to reopen it first.',
        );
      }
    }
    await tx
      .update(documents)
      .set({ deletedAt: new Date(), deletedBy: ctx.userId })
      .where(and(eq(documents.tenantId, ctx.tenantId), eq(documents.id, file.id)));
    if (requirement && lastFile && ['received', 'verified'].includes(requirement.status)) {
      await tx
        .update(documentRequirements)
        .set({ status: 'pending', updatedBy: ctx.userId })
        .where(
          and(
            eq(documentRequirements.tenantId, ctx.tenantId),
            eq(documentRequirements.id, requirement.id),
          ),
        );
    }
    await audit(tx, ctx, {
      action: 'delete',
      entityType: 'document',
      entityId: file.id,
      context: { requirementId: file.requirementId, contactId: file.contactId },
    });
    return { id: file.id };
  });
}

/* ----------------------------------------------------------------------------------------- */
/* Merging and erasing people (called by src/modules/contacts/privacy.ts)                     */
/* ----------------------------------------------------------------------------------------- */

/** Brings the duplicate's documents onto the kept record, inside the merge's transaction. */
export async function mergeContactDocuments(tx: Tx, keepId: string, dropId: string): Promise<void> {
  await tx.execute(sql`select app.merge_contact_documents(${keepId}::uuid, ${dropId}::uuid)`);
}

/**
 * Deletes an erased person's file records inside the erasure's transaction and returns the
 * storage paths, which the caller removes from storage once the erasure has committed.
 */
export async function eraseContactDocuments(tx: Tx, contactId: string): Promise<string[]> {
  const rows = (await tx.execute(
    sql`select path from app.erase_contact_documents(${contactId}::uuid) as path`,
  )) as unknown as { path: string }[];
  return rows.map((row) => row.path);
}

/* ----------------------------------------------------------------------------------------- */
/* Stage gates (ADR-106)                                                                       */
/* ----------------------------------------------------------------------------------------- */

const GATE_STATUS: Record<DocumentStatus, string> = {
  pending: 'not received yet',
  received: 'waiting to be verified',
  rejected: 'rejected',
  verified: 'verified',
  waived: 'waived',
};
const GATE_LISTED = 6;

/**
 * Refuses entry to a stage while documents it needs are not verified or waived. The caller has
 * already checked that the person may see and move the opportunity. The check itself is
 * `app.stage_documents_missing`, so someone who may move an opportunity but not see documents is
 * still told what blocks it: type names and statuses only.
 */
export async function assertStageDocuments(
  tx: Tx,
  opportunityId: string,
  stage: { id: string; name: string },
): Promise<void> {
  const rows = (await tx.execute(sql`
    select type_name, item_title, status
    from app.stage_documents_missing(${opportunityId}::uuid, ${stage.id}::uuid)`)) as unknown as {
    type_name: string;
    item_title: string | null;
    status: DocumentStatus | null;
  }[];
  if (rows.length === 0) return;
  const listed = rows.slice(0, GATE_LISTED).map((row) => {
    const what = row.item_title ? `${row.type_name} for ${row.item_title}` : row.type_name;
    return `${what} (${row.status ? GATE_STATUS[row.status] : 'not on the checklist'})`;
  });
  const more = rows.length > GATE_LISTED ? `, and ${rows.length - GATE_LISTED} more` : '';
  throw new AppError(
    'VALIDATION',
    `Before moving to ${stage.name}, verify or waive: ${listed.join(', ')}${more}.`,
  );
}

/**
 * Sets the documents a stage needs. The caller (the pipeline editor's service, settings.manage)
 * has checked the stage may carry gates; this checks the types: this business's, still in use
 * (or already on the gate), and meant for this pipeline or every pipeline. Returns the ids before
 * and after, for the caller's audit row.
 */
export async function saveStageDocumentGate(
  tx: Tx,
  ctx: TenantContext,
  stage: { id: string; pipelineId: string },
  typeIds: string[],
): Promise<{ before: string[]; after: string[] }> {
  requirePermission(ctx, 'settings.manage');
  const wanted = [...new Set(typeIds)];
  const current = await tx
    .select({ typeId: pipelineStageDocuments.documentTypeId })
    .from(pipelineStageDocuments)
    .where(
      and(
        eq(pipelineStageDocuments.tenantId, ctx.tenantId),
        eq(pipelineStageDocuments.stageId, stage.id),
      ),
    );
  const before = current.map((row) => row.typeId).sort();
  const adding = wanted.filter((id) => !before.includes(id));
  if (adding.length > 0) {
    const found = await tx
      .select({
        id: documentTypes.id,
        pipelineId: documentTypes.pipelineId,
        isActive: documentTypes.isActive,
      })
      .from(documentTypes)
      .where(and(eq(documentTypes.tenantId, ctx.tenantId), inArray(documentTypes.id, adding)));
    const usable = found.filter(
      (type) => type.isActive && (type.pipelineId === null || type.pipelineId === stage.pipelineId),
    );
    if (usable.length !== adding.length) {
      throw new AppError('VALIDATION', 'Choose documents used in this pipeline.', {
        documentTypeIds: ['Choose one from the list'],
      });
    }
    await tx.insert(pipelineStageDocuments).values(
      adding.map((documentTypeId) => ({
        tenantId: ctx.tenantId,
        stageId: stage.id,
        documentTypeId,
      })),
    );
  }
  const removing = before.filter((id) => !wanted.includes(id));
  if (removing.length > 0) {
    await tx
      .delete(pipelineStageDocuments)
      .where(
        and(
          eq(pipelineStageDocuments.tenantId, ctx.tenantId),
          eq(pipelineStageDocuments.stageId, stage.id),
          inArray(pipelineStageDocuments.documentTypeId, removing),
        ),
      );
  }
  return { before, after: [...wanted].sort() };
}
