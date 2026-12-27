import 'server-only';

import { createHash, randomUUID } from 'node:crypto';

import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import { employeeAvailability, employeeDocuments, employeeNotes, employees } from '@/db/schema';
import { AppError } from '@/lib/errors';
import {
  displayFileName,
  MAX_RECORD_FILE_BYTES,
  matchesRecordFile,
  RECORD_FILE_FORMATS,
  recordFileExtension,
  recordFileProblem,
} from '@/modules/documents/formats';
import { listMemberIdsWithPermission } from '@/modules/members/queries';
import { deliverEmails, notify, type PendingEmail } from '@/modules/notifications/service';
import { audit } from '@/server/audit';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';
import { createDownloadUrl, createUploadTicket, readObject, removeObject } from '@/server/storage';
import { refuseUnsafeUpload } from '@/server/upload-scan';

import { OWN_CATEGORIES, staffDocumentType } from './catalog';
import type {
  SaveAvailabilityInput,
  SaveStaffDocumentInput,
  StartStaffUploadInput,
  UpdateStaffDocumentInput,
} from './schemas';

/**
 * Whose file this is. An id needs employees.manage; null is the signed-in person's own record,
 * found through the database, because staff cannot read the employees table.
 */
async function resolvePerson(
  tx: Tx,
  ctx: TenantContext,
  employeeId: string | null,
): Promise<{ id: string; own: boolean }> {
  if (employeeId === null) {
    const [mine] = ctx.tenant.features.includes('staff')
      ? ((await tx.execute(sql`select id from app.my_employee_ids() as id`)) as unknown as {
          id: string;
        }[])
      : [];
    if (!mine) throw new AppError('NOT_FOUND', 'You do not have a staff record here.');
    return { id: mine.id, own: true };
  }
  requirePermission(ctx, 'employees.manage');
  const [person] = await tx
    .select({ id: employees.id })
    .from(employees)
    .where(
      and(
        eq(employees.tenantId, ctx.tenantId),
        eq(employees.id, employeeId),
        isNull(employees.deletedAt),
      ),
    )
    .limit(1);
  if (!person) throw new AppError('NOT_FOUND', 'That person was not found.');
  return { id: person.id, own: false };
}

/** Step one of an upload: a one-time ticket for a path the server chose in the person's folder. */
export async function startStaffUpload(
  ctx: TenantContext,
  input: StartStaffUploadInput,
): Promise<{ path: string; token: string }> {
  const problem = recordFileProblem(input.fileName, input.sizeBytes);
  if (problem) throw new AppError('VALIDATION', problem);
  const person = await withRls(ctx, (tx) => resolvePerson(tx, ctx, input.employeeId));
  const extension = recordFileExtension(input.fileName);
  return createUploadTicket(`${ctx.tenantId}/staff/${person.id}/${randomUUID()}.${extension}`);
}

/** Checks a file that has arrived is what it claims to be and safe; a refused one is deleted. */
async function acceptFile(
  ctx: TenantContext,
  personId: string,
  file: { path: string; fileName: string },
) {
  const extension = recordFileExtension(file.fileName);
  // The path came back from the browser, so it is checked against the one we would issue.
  const expected = new RegExp(
    `^${ctx.tenantId}/staff/${personId}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\\.${extension}$`,
  );
  if (!extension || !expected.test(file.path)) {
    throw new AppError('VALIDATION', 'That upload could not be matched to a file.');
  }
  // A finish step sent twice must never delete a file a document already names.
  const isRecorded = () =>
    withRls(ctx, async (tx) => {
      const [row] = await tx
        .select({ id: employeeDocuments.id })
        .from(employeeDocuments)
        .where(
          and(
            eq(employeeDocuments.tenantId, ctx.tenantId),
            eq(employeeDocuments.storagePath, file.path),
          ),
        )
        .limit(1);
      return Boolean(row);
    });
  if (await isRecorded()) throw new AppError('CONFLICT', 'That file has already been saved.');
  const bytes = await readObject(file.path);
  if (!bytes) throw new AppError('NOT_FOUND', 'The upload did not arrive. Try again.');
  if (
    bytes.length === 0 ||
    bytes.length > MAX_RECORD_FILE_BYTES ||
    !matchesRecordFile(extension, bytes)
  ) {
    await removeObject(file.path);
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
    path: file.path,
    area: 'employee_document',
    ctx,
    isRecorded,
  });
  return {
    storagePath: file.path,
    fileName: displayFileName(file.fileName),
    mimeType: RECORD_FILE_FORMATS[extension].mimeType,
    sizeBytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

function pathTaken(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string; constraint_name?: string } } | null)?.cause;
  return cause?.code === '23505' && cause.constraint_name === 'employee_documents_storage_path_key';
}

async function loadDocument(tx: Tx, ctx: TenantContext, id: string) {
  const [row] = await tx
    .select({
      id: employeeDocuments.id,
      employeeId: employeeDocuments.employeeId,
      category: employeeDocuments.category,
      documentType: employeeDocuments.documentType,
      title: employeeDocuments.title,
      issuer: employeeDocuments.issuer,
      issuedOn: employeeDocuments.issuedOn,
      expiresOn: employeeDocuments.expiresOn,
      storagePath: employeeDocuments.storagePath,
      fileName: employeeDocuments.fileName,
      replacesId: employeeDocuments.replacesId,
      supersededAt: employeeDocuments.supersededAt,
      checkedAt: employeeDocuments.checkedAt,
    })
    .from(employeeDocuments)
    .where(
      and(
        eq(employeeDocuments.tenantId, ctx.tenantId),
        eq(employeeDocuments.id, id),
        isNull(employeeDocuments.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw new AppError('NOT_FOUND', 'That document was not found.');
  return row;
}

const byId = (ctx: TenantContext, id: string) =>
  and(eq(employeeDocuments.tenantId, ctx.tenantId), eq(employeeDocuments.id, id));

/** Moves the document a checked renewal replaces into history, which stops its reminders. */
async function supersede(tx: Tx, ctx: TenantContext, id: string) {
  await tx
    .update(employeeDocuments)
    .set({ supersededAt: new Date(), updatedBy: ctx.userId })
    .where(and(byId(ctx, id), isNull(employeeDocuments.supersededAt)));
}

/**
 * Step two: puts a document on a person's file, with its upload when there is one. An admin's is
 * filed at once. One a person sends in about themselves waits to be checked, and until then the
 * document it renews stays current with its reminders, so a wrong date cannot silence them.
 */
export async function saveStaffDocument(
  ctx: TenantContext,
  input: SaveStaffDocumentInput,
): Promise<{ id: string }> {
  const type = staffDocumentType(input.documentType);
  const person = await withRls(ctx, (tx) => resolvePerson(tx, ctx, input.employeeId));
  if (person.own) {
    if (!OWN_CATEGORIES.includes(type.category)) {
      throw new AppError('VALIDATION', 'Choose what the document is.', {
        documentType: ['Choose another kind'],
      });
    }
    if (!input.file) {
      throw new AppError('VALIDATION', 'Choose the file to send.', { file: ['Choose a file'] });
    }
  }
  const file = input.file ? await acceptFile(ctx, person.id, input.file) : null;
  const admins = person.own ? await listMemberIdsWithPermission(ctx, 'employees.manage') : [];

  try {
    const { created, emails } = await withRls(ctx, async (tx) => {
      if (input.replacesId) {
        const old = await loadDocument(tx, ctx, input.replacesId);
        if (old.employeeId !== person.id) {
          throw new AppError('NOT_FOUND', 'That document was not found.');
        }
        if (old.category !== type.category || old.supersededAt || !old.checkedAt) {
          throw new AppError('CONFLICT', 'That document can no longer be renewed. Add a new one.');
        }
      }
      const checked = person.own ? null : new Date();
      const [created] = await tx
        .insert(employeeDocuments)
        .values({
          tenantId: ctx.tenantId,
          employeeId: person.id,
          category: type.category,
          documentType: input.documentType,
          title: input.title ?? type.label,
          issuer: input.issuer,
          issuedOn: input.issuedOn,
          expiresOn: input.expiresOn,
          ...file,
          replacesId: input.replacesId,
          checkedAt: checked,
          checkedBy: checked ? ctx.userId : null,
          uploadedBy: ctx.userId,
          updatedBy: ctx.userId,
        })
        .returning({ id: employeeDocuments.id });
      if (!created) throw new AppError('INTERNAL', 'Could not save the document.');
      if (checked && input.replacesId) await supersede(tx, ctx, input.replacesId);
      // The kind of document only: a title or a date is personal and stays out of the log.
      await audit(tx, ctx, {
        action: 'create',
        entityType: 'employee_document',
        entityId: created.id,
        context: {
          employeeId: person.id,
          documentType: input.documentType,
          ...(person.own ? { sentByStaff: true } : {}),
          ...(input.replacesId ? { renews: input.replacesId } : {}),
        },
      });
      let emails: PendingEmail[] = [];
      if (person.own) {
        emails = await notify(
          tx,
          ctx,
          admins.map((userId) => ({
            userId,
            type: 'staff_document_uploaded',
            title: `${type.label} sent in to check`,
            url: `/staff/${person.id}?section=documents&tab=${
              type.category === 'qualification' ? 'qualifications' : 'files'
            }`,
            email: true,
          })),
        );
      }
      return { created, emails };
    });
    await deliverEmails(ctx, emails).catch(() => undefined);
    return created;
  } catch (error) {
    if (pathTaken(error)) throw new AppError('CONFLICT', 'That file has already been saved.');
    if (file) await removeObject(file.storagePath);
    throw error;
  }
}

export async function updateStaffDocument(
  ctx: TenantContext,
  input: UpdateStaffDocumentInput,
): Promise<{ id: string }> {
  requirePermission(ctx, 'employees.manage');
  return withRls(ctx, async (tx) => {
    const current = await loadDocument(tx, ctx, input.id);
    const { id, ...next } = input;
    const changed = (Object.keys(next) as (keyof typeof next)[]).filter(
      (key) => next[key] !== current[key],
    );
    if (changed.length === 0) return { id };
    await tx
      .update(employeeDocuments)
      .set({ ...next, updatedBy: ctx.userId })
      .where(byId(ctx, id));
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'employee_document',
      entityId: id,
      context: { employeeId: current.employeeId, fields: changed },
    });
    return { id };
  });
}

/** An admin has looked at a document a person sent in: it now counts, and replaces the old one. */
export async function checkStaffDocument(ctx: TenantContext, id: string): Promise<{ id: string }> {
  requirePermission(ctx, 'employees.manage');
  return withRls(ctx, async (tx) => {
    const current = await loadDocument(tx, ctx, id);
    if (current.checkedAt) return { id };
    await tx
      .update(employeeDocuments)
      .set({ checkedAt: new Date(), checkedBy: ctx.userId, updatedBy: ctx.userId })
      .where(byId(ctx, id));
    if (current.replacesId) await supersede(tx, ctx, current.replacesId);
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'employee_document',
      entityId: id,
      context: { employeeId: current.employeeId, checked: true },
    });
    return { id };
  });
}

/**
 * Takes a document off the file. The stored file is deleted for good, because an identity
 * document should not be kept once nobody needs it. If it had replaced another, that one is
 * current again and its reminders resume.
 */
export async function removeStaffDocument(ctx: TenantContext, id: string): Promise<{ id: string }> {
  requirePermission(ctx, 'employees.manage');
  const path = await withRls(ctx, async (tx) => {
    const current = await loadDocument(tx, ctx, id);
    await tx
      .update(employeeDocuments)
      .set({ deletedAt: new Date(), deletedBy: ctx.userId, updatedBy: ctx.userId })
      .where(byId(ctx, id));
    if (current.replacesId && current.checkedAt && !current.supersededAt) {
      await tx
        .update(employeeDocuments)
        .set({ supersededAt: null, updatedBy: ctx.userId })
        .where(and(byId(ctx, current.replacesId), isNull(employeeDocuments.deletedAt)));
    }
    await audit(tx, ctx, {
      action: 'delete',
      entityType: 'employee_document',
      entityId: id,
      context: { employeeId: current.employeeId, documentType: current.documentType },
    });
    return current.storagePath;
  });
  if (path) await removeObject(path);
  return { id };
}

/** A one-minute link. The database shows staff only their own documents; every use is audited. */
export async function getStaffDocumentUrl(
  ctx: TenantContext,
  id: string,
): Promise<{ url: string }> {
  const file = await withRls(ctx, async (tx) => {
    const found = await loadDocument(tx, ctx, id);
    if (!found.storagePath || !found.fileName) {
      throw new AppError('NOT_FOUND', 'No file was added for that document.');
    }
    await audit(tx, ctx, {
      action: 'download',
      entityType: 'employee_document',
      entityId: id,
      context: { employeeId: found.employeeId, documentType: found.documentType },
    });
    return { path: found.storagePath, name: found.fileName };
  });
  return { url: await createDownloadUrl(file.path, file.name) };
}

export async function addStaffNote(
  ctx: TenantContext,
  input: { employeeId: string; body: string },
): Promise<{ id: string }> {
  requirePermission(ctx, 'employees.manage');
  return withRls(ctx, async (tx) => {
    const person = await resolvePerson(tx, ctx, input.employeeId);
    const [created] = await tx
      .insert(employeeNotes)
      .values({
        tenantId: ctx.tenantId,
        employeeId: person.id,
        body: input.body,
        createdBy: ctx.userId,
      })
      .returning({ id: employeeNotes.id });
    if (!created) throw new AppError('INTERNAL', 'Could not save the note.');
    await audit(tx, ctx, {
      action: 'create',
      entityType: 'employee_note',
      entityId: created.id,
      context: { employeeId: person.id },
    });
    return created;
  });
}

export async function removeStaffNote(ctx: TenantContext, id: string): Promise<{ id: string }> {
  requirePermission(ctx, 'employees.manage');
  return withRls(ctx, async (tx) => {
    const [removed] = await tx
      .update(employeeNotes)
      .set({ deletedAt: new Date(), deletedBy: ctx.userId })
      .where(
        and(
          eq(employeeNotes.tenantId, ctx.tenantId),
          eq(employeeNotes.id, id),
          isNull(employeeNotes.deletedAt),
        ),
      )
      .returning({ id: employeeNotes.id, employeeId: employeeNotes.employeeId });
    if (!removed) throw new AppError('NOT_FOUND', 'That note was not found.');
    await audit(tx, ctx, {
      action: 'delete',
      entityType: 'employee_note',
      entityId: id,
      context: { employeeId: removed.employeeId },
    });
    return { id };
  });
}

export async function saveAvailability(
  ctx: TenantContext,
  input: SaveAvailabilityInput,
): Promise<{ id: string }> {
  requirePermission(ctx, 'employees.manage');
  return withRls(ctx, async (tx) => {
    const person = await resolvePerson(tx, ctx, input.employeeId);
    const weekdays = input.days.map((day) => day.weekday);
    if (weekdays.length === 0) return { id: person.id };
    await tx
      .delete(employeeAvailability)
      .where(
        and(
          eq(employeeAvailability.tenantId, ctx.tenantId),
          eq(employeeAvailability.employeeId, person.id),
          inArray(employeeAvailability.weekday, weekdays),
        ),
      );
    const known = input.days.filter((day) => day.kind !== 'unknown');
    if (known.length > 0) {
      await tx.insert(employeeAvailability).values(
        known.map((day) => ({
          tenantId: ctx.tenantId,
          employeeId: person.id,
          weekday: day.weekday,
          kind: day.kind,
          fromTime: day.kind === 'between' ? day.from : null,
          toTime: day.kind === 'between' ? day.to : null,
          updatedBy: ctx.userId,
        })),
      );
    }
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'employee',
      entityId: person.id,
      context: { availability: true },
    });
    return { id: person.id };
  });
}
