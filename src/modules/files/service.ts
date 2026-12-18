import 'server-only';

import { randomUUID } from 'node:crypto';

import { and, eq, gt, isNotNull, isNull, ne, sql } from 'drizzle-orm';

import {
  libraryDocumentEditors,
  libraryDocuments,
  libraryDocumentVersions,
  users,
} from '@/db/schema';
import { AppError } from '@/lib/errors';
import { audit } from '@/server/audit';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';
import {
  createDownloadUrl,
  createUploadTicket,
  readObject,
  removeObject,
  writeObject,
} from '@/server/storage';
import { refuseUnsafeUpload } from '@/server/upload-scan';

import { BIN_DAYS } from './bin';
import { blankFile } from './blank-files';
import {
  DOCUMENT_FORMATS,
  MAX_DOCUMENT_BYTES,
  matchesFormat,
  splitFileName,
  type DocumentExtension,
} from './formats';

/**
 * Step one of an upload: checks the file is one we accept and hands back a one-time ticket to
 * put it at a path the server chose. The browser then sends the bytes straight to storage, so
 * large files never pass through a server action.
 */
export async function startUpload(
  ctx: TenantContext,
  input: { fileName: string; sizeBytes: number },
): Promise<{ path: string; token: string }> {
  requirePermission(ctx, 'files.manage');
  const parts = splitFileName(input.fileName);
  if (!parts) {
    throw new AppError('VALIDATION', 'Only Word, Excel, PowerPoint and PDF files can be added.', {
      fileName: ['Use a .docx, .xlsx, .pptx or .pdf file'],
    });
  }
  return createUploadTicket(`${ctx.tenantId}/library/${randomUUID()}.${parts.extension}`);
}

/**
 * Step two: confirms what arrived really is the kind of file it claims to be and is within the
 * size limit, then records it. Anything that fails is removed from storage again.
 */
export async function finishUpload(
  ctx: TenantContext,
  input: { path: string; fileName: string; folder: string | null },
): Promise<{ id: string }> {
  requirePermission(ctx, 'files.manage');
  const parts = splitFileName(input.fileName);
  // The path came back from the browser, so it is checked rather than trusted.
  if (
    !parts ||
    !input.path.startsWith(`${ctx.tenantId}/library/`) ||
    !input.path.endsWith(`.${parts.extension}`)
  ) {
    throw new AppError('VALIDATION', 'That upload could not be matched to a file.');
  }
  const bytes = await readObject(input.path);
  if (!bytes) throw new AppError('NOT_FOUND', 'The upload did not arrive. Try again.');
  if (
    bytes.length === 0 ||
    bytes.length > MAX_DOCUMENT_BYTES ||
    !matchesFormat(parts.extension, bytes)
  ) {
    await removeObject(input.path);
    throw new AppError(
      'VALIDATION',
      bytes.length > MAX_DOCUMENT_BYTES
        ? 'Files can be up to 15 MB.'
        : `That file is not a valid ${DOCUMENT_FORMATS[parts.extension].label}.`,
    );
  }
  await refuseUnsafeUpload({
    bytes,
    type: parts.extension,
    path: input.path,
    area: 'library_document',
    ctx,
    isRecorded: () => versionNamesPath(ctx, input.path),
  });

  return withRls(ctx, (tx) =>
    recordNewDocument(tx, ctx, {
      name: parts.name,
      extension: parts.extension,
      folder: input.folder,
      path: input.path,
      sizeBytes: bytes.length,
    }),
  );
}

/** Whether a saved version already names this path (a finish step sent twice). */
function versionNamesPath(ctx: TenantContext, path: string): Promise<boolean> {
  return withRls(ctx, async (tx) => {
    const [row] = await tx
      .select({ id: libraryDocumentVersions.id })
      .from(libraryDocumentVersions)
      .where(
        and(
          eq(libraryDocumentVersions.tenantId, ctx.tenantId),
          eq(libraryDocumentVersions.storagePath, path),
        ),
      )
      .limit(1);
    return Boolean(row);
  });
}

/** Records a stored file as a new document, at version one. */
async function recordNewDocument(
  tx: Tx,
  ctx: TenantContext,
  input: {
    name: string;
    extension: DocumentExtension;
    folder: string | null;
    path: string;
    sizeBytes: number;
  },
): Promise<{ id: string }> {
  const [created] = await tx
    .insert(libraryDocuments)
    .values({
      tenantId: ctx.tenantId,
      name: input.name,
      extension: input.extension,
      mimeType: DOCUMENT_FORMATS[input.extension].mimeType,
      sizeBytes: input.sizeBytes,
      folder: input.folder,
      storagePath: input.path,
      createdBy: ctx.userId,
      updatedBy: ctx.userId,
    })
    .returning({ id: libraryDocuments.id });
  if (!created) throw new AppError('INTERNAL', 'Could not save the document.');
  await tx.insert(libraryDocumentVersions).values({
    tenantId: ctx.tenantId,
    documentId: created.id,
    version: 1,
    storagePath: input.path,
    sizeBytes: input.sizeBytes,
    createdBy: ctx.userId,
  });
  await audit(tx, ctx, { action: 'create', entityType: 'library_document', entityId: created.id });
  return created;
}

/**
 * "New document": a blank Word, Excel or PowerPoint file, stored as version one of a new
 * document, ready to open in the editor.
 */
export async function createBlankDocument(
  ctx: TenantContext,
  input: { kind: 'docx' | 'xlsx' | 'pptx'; name: string; folder: string | null },
): Promise<{ id: string }> {
  requirePermission(ctx, 'files.manage');
  const bytes = blankFile(input.kind);
  const path = `${ctx.tenantId}/library/${randomUUID()}.${input.kind}`;
  await writeObject(path, bytes, DOCUMENT_FORMATS[input.kind].mimeType);
  try {
    return await withRls(ctx, (tx) =>
      recordNewDocument(tx, ctx, {
        name: input.name,
        extension: input.kind,
        folder: input.folder,
        path,
        sizeBytes: bytes.length,
      }),
    );
  } catch (error) {
    await removeObject(path);
    throw error;
  }
}

export async function renameDocument(
  ctx: TenantContext,
  input: { id: string; name: string; folder: string | null },
): Promise<{ id: string }> {
  requirePermission(ctx, 'files.manage');
  return withRls(ctx, async (tx) => {
    const [updated] = await tx
      .update(libraryDocuments)
      .set({ name: input.name, folder: input.folder, updatedBy: ctx.userId })
      .where(
        and(
          eq(libraryDocuments.tenantId, ctx.tenantId),
          eq(libraryDocuments.id, input.id),
          isNull(libraryDocuments.deletedAt),
        ),
      )
      .returning({ id: libraryDocuments.id });
    if (!updated) throw new AppError('NOT_FOUND', 'That document was not found.');
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'library_document',
      entityId: updated.id,
    });
    return updated;
  });
}

/** Takes a document out of the library. Its stored versions are kept, so it can be recovered. */
/**
 * Moves a document to the Bin (ADR-110). The database stamps when and by whom, so the 30 days and
 * the record cannot be bent from here. Nobody can open, download or edit it while it is there.
 */
export async function deleteDocument(ctx: TenantContext, id: string): Promise<{ id: string }> {
  requirePermission(ctx, 'files.manage');
  return withRls(ctx, async (tx) => {
    const [removed] = await tx
      .update(libraryDocuments)
      .set({ deletedAt: new Date(), updatedBy: ctx.userId })
      .where(
        and(
          eq(libraryDocuments.tenantId, ctx.tenantId),
          eq(libraryDocuments.id, id),
          isNull(libraryDocuments.deletedAt),
        ),
      )
      .returning({ id: libraryDocuments.id });
    if (!removed) throw new AppError('NOT_FOUND', 'That document was not found.');
    await audit(tx, ctx, {
      action: 'delete',
      entityType: 'library_document',
      entityId: id,
      context: { bin: 'moved' },
    });
    return removed;
  });
}

/** Brings a document back from the Bin, as it was, while its 30 days last (ADR-110). */
export async function restoreDocument(ctx: TenantContext, id: string): Promise<{ id: string }> {
  requirePermission(ctx, 'files.manage');
  return withRls(ctx, async (tx) => {
    const [restored] = await tx
      .update(libraryDocuments)
      .set({ deletedAt: null, updatedBy: ctx.userId })
      .where(
        and(
          eq(libraryDocuments.tenantId, ctx.tenantId),
          eq(libraryDocuments.id, id),
          isNotNull(libraryDocuments.deletedAt),
          isNull(libraryDocuments.purgedAt),
          sql`${libraryDocuments.deletedAt} > now() - make_interval(days => ${BIN_DAYS})`,
        ),
      )
      .returning({ id: libraryDocuments.id });
    if (!restored) {
      throw new AppError(
        'NOT_FOUND',
        'That document is no longer in the Bin. After 30 days a deleted document is removed for good.',
      );
    }
    await audit(tx, ctx, { action: 'restore', entityType: 'library_document', entityId: id });
    return restored;
  });
}

/**
 * Opening a document in the browser editor (ADR-108): a one-minute link to the current version's
 * file, which the page fetches and hands to the editor. That puts the content in the person's
 * browser, so it is audited as a download of that version, the same as the Download button.
 */
export async function openForEditing(
  ctx: TenantContext,
  id: string,
): Promise<{ url: string; version: number; fileName: string }> {
  requirePermission(ctx, 'files.view');
  const opened = await withRls(ctx, async (tx) => {
    const [document] = await tx
      .select({
        name: libraryDocuments.name,
        extension: libraryDocuments.extension,
        version: libraryDocuments.version,
        storagePath: libraryDocuments.storagePath,
      })
      .from(libraryDocuments)
      .where(
        and(
          eq(libraryDocuments.tenantId, ctx.tenantId),
          eq(libraryDocuments.id, id),
          isNull(libraryDocuments.deletedAt),
        ),
      )
      .limit(1);
    if (!document) throw new AppError('NOT_FOUND', 'That document was not found.');
    await audit(tx, ctx, {
      action: 'download',
      entityType: 'library_document',
      entityId: id,
      context: { version: document.version, via: 'editor' },
    });
    return { ...document, fileName: `${document.name}.${document.extension}` };
  });
  return {
    url: await createDownloadUrl(opened.storagePath, opened.fileName),
    version: opened.version,
    fileName: opened.fileName,
  };
}

/** Step one of saving from the editor: a one-time ticket for the edited file. */
export async function startSave(
  ctx: TenantContext,
  input: { id: string; sizeBytes: number },
): Promise<{ path: string; token: string }> {
  requirePermission(ctx, 'files.edit');
  const [document] = await withRls(ctx, (tx) =>
    tx
      .select({ extension: libraryDocuments.extension })
      .from(libraryDocuments)
      .where(
        and(
          eq(libraryDocuments.tenantId, ctx.tenantId),
          eq(libraryDocuments.id, input.id),
          isNull(libraryDocuments.deletedAt),
        ),
      )
      .limit(1),
  );
  if (!document) throw new AppError('NOT_FOUND', 'That document was not found.');
  return createUploadTicket(`${ctx.tenantId}/library/${randomUUID()}.${document.extension}`);
}

export type SaveResult = { version: number; replaced: boolean };

/**
 * Step two: checks the edited file and stores it.
 *
 * `fromVersion` is the version the editor holds. If someone saved after it, the save is refused
 * with CONFLICT rather than quietly replacing their work; the person can then save theirs as the
 * newest version (`force`), and the other version stays in the history.
 *
 * The editor saves on its own every little while, so one editing session (`session`, made by the
 * page when it opens) keeps one version: its first save adds a version, later ones replace that
 * version's file. A version an e-signature request pinned is never replaced (ADR-094); the save
 * then becomes a new version instead.
 */
export async function finishSave(
  ctx: TenantContext,
  input: { id: string; path: string; fromVersion: number; session: string; force?: boolean },
): Promise<SaveResult> {
  requirePermission(ctx, 'files.edit');
  // The path came back from the browser, so it is checked rather than trusted.
  if (!input.path.startsWith(`${ctx.tenantId}/library/`)) {
    throw new AppError('VALIDATION', 'That save could not be matched to a file.');
  }
  const discard = () => removeObject(input.path);
  const [document] = await withRls(ctx, (tx) =>
    tx
      .select({ extension: libraryDocuments.extension })
      .from(libraryDocuments)
      .where(
        and(
          eq(libraryDocuments.tenantId, ctx.tenantId),
          eq(libraryDocuments.id, input.id),
          isNull(libraryDocuments.deletedAt),
        ),
      )
      .limit(1),
  );
  if (!document || !input.path.endsWith(`.${document.extension}`)) {
    await discard();
    throw new AppError('NOT_FOUND', 'That document was not found.');
  }
  const extension = document.extension as DocumentExtension;
  const bytes = await readObject(input.path);
  if (!bytes) throw new AppError('NOT_FOUND', 'The save did not arrive. Try again.');
  if (bytes.length === 0 || bytes.length > MAX_DOCUMENT_BYTES || !matchesFormat(extension, bytes)) {
    await discard();
    throw new AppError(
      'VALIDATION',
      bytes.length > MAX_DOCUMENT_BYTES
        ? 'The document is now larger than 15 MB, so it cannot be saved here.'
        : `The editor did not return a valid ${DOCUMENT_FORMATS[extension].label}.`,
    );
  }
  // What the editor saves is checked like any upload: the browser could send anything.
  await refuseUnsafeUpload({
    bytes,
    type: extension,
    path: input.path,
    area: 'library_document',
    ctx,
    isRecorded: () => versionNamesPath(ctx, input.path),
  });

  let replacedPath: string | null = null;
  let result: SaveResult;
  try {
    result = await withRls(ctx, async (tx): Promise<SaveResult> => {
      const [current] = await tx
        .select({ version: libraryDocuments.version, storagePath: libraryDocuments.storagePath })
        .from(libraryDocuments)
        .where(
          and(
            eq(libraryDocuments.tenantId, ctx.tenantId),
            eq(libraryDocuments.id, input.id),
            isNull(libraryDocuments.deletedAt),
          ),
        )
        .for('update')
        .limit(1);
      if (!current) throw new AppError('NOT_FOUND', 'That document was not found.');
      if (current.version !== input.fromVersion && !input.force) {
        throw new AppError(
          'CONFLICT',
          'Someone saved a newer version while you were editing. Your changes are not saved yet.',
        );
      }

      if (!input.force && current.version === input.fromVersion) {
        const replaced = await replaceSessionVersion(tx, ctx, {
          id: input.id,
          version: current.version,
          session: input.session,
          path: input.path,
          sizeBytes: bytes.length,
        });
        if (replaced) {
          replacedPath = current.storagePath;
          return { version: current.version, replaced: true };
        }
      }

      const version = current.version + 1;
      await tx
        .update(libraryDocuments)
        .set({ version, storagePath: input.path, sizeBytes: bytes.length, updatedBy: ctx.userId })
        .where(and(eq(libraryDocuments.tenantId, ctx.tenantId), eq(libraryDocuments.id, input.id)));
      await tx.insert(libraryDocumentVersions).values({
        tenantId: ctx.tenantId,
        documentId: input.id,
        version,
        storagePath: input.path,
        sizeBytes: bytes.length,
        createdBy: ctx.userId,
        editSession: input.session,
      });
      await audit(tx, ctx, {
        action: 'update',
        entityType: 'library_document',
        entityId: input.id,
        context: { version, via: 'editor' },
      });
      return { version, replaced: false };
    });
  } catch (error) {
    await discard();
    throw error;
  }
  // The file this session saved a moment ago, now superseded by the one just stored. Outside the
  // try: once committed, the new file is the document's, and must never be discarded.
  if (replacedPath) await removeObject(replacedPath).catch(() => undefined);
  return result;
}

/**
 * Replaces the file of the current version when this same person's same editing session saved
 * it. False when that is not the case, or when the database refuses because an e-signature
 * request pinned the file; the caller then adds a new version.
 */
async function replaceSessionVersion(
  tx: Tx,
  ctx: TenantContext,
  input: { id: string; version: number; session: string; path: string; sizeBytes: number },
): Promise<boolean> {
  const [own] = await tx
    .select({ storagePath: libraryDocumentVersions.storagePath })
    .from(libraryDocumentVersions)
    .where(
      and(
        eq(libraryDocumentVersions.tenantId, ctx.tenantId),
        eq(libraryDocumentVersions.documentId, input.id),
        eq(libraryDocumentVersions.version, input.version),
        eq(libraryDocumentVersions.createdBy, ctx.userId),
        eq(libraryDocumentVersions.editSession, input.session),
        gt(libraryDocumentVersions.createdAt, sql`now() - interval '12 hours'`),
      ),
    )
    .limit(1);
  if (!own) return false;
  try {
    // A savepoint, so a refusal from the database leaves the outer save able to carry on.
    await tx.transaction(async (savepoint) => {
      await savepoint
        .update(libraryDocumentVersions)
        .set({ storagePath: input.path, sizeBytes: input.sizeBytes })
        .where(
          and(
            eq(libraryDocumentVersions.tenantId, ctx.tenantId),
            eq(libraryDocumentVersions.documentId, input.id),
            eq(libraryDocumentVersions.version, input.version),
          ),
        );
      await savepoint
        .update(libraryDocuments)
        .set({ storagePath: input.path, sizeBytes: input.sizeBytes, updatedBy: ctx.userId })
        .where(and(eq(libraryDocuments.tenantId, ctx.tenantId), eq(libraryDocuments.id, input.id)));
    });
  } catch (error) {
    if (pinnedBySignature(error)) return false;
    throw error;
  }
  await audit(tx, ctx, {
    action: 'update',
    entityType: 'library_document',
    entityId: input.id,
    context: { version: input.version, via: 'editor', replaced: true },
  });
  return true;
}

/** The versions guard's refusal for a file an e-signature request pinned (SQLSTATE 55006). */
function pinnedBySignature(error: unknown): boolean {
  for (let cause: unknown = error; cause && typeof cause === 'object';) {
    if ('code' in cause && (cause as { code: unknown }).code === '55006') return true;
    cause = 'cause' in cause ? (cause as { cause: unknown }).cause : null;
  }
  return false;
}

/** How long an open editor counts as "editing" without renewing. It renews every minute. */
const EDITING_TTL = sql`now() + interval '2 minutes'`;

/**
 * Records that this person has the document open in the editor, or has closed it, and returns
 * the others who have it open, so the page can say so.
 */
export async function markEditing(
  ctx: TenantContext,
  input: { id: string; open: boolean },
): Promise<{ others: string[] }> {
  requirePermission(ctx, 'files.edit');
  return withRls(ctx, async (tx) => {
    const [document] = await tx
      .select({ id: libraryDocuments.id })
      .from(libraryDocuments)
      .where(
        and(
          eq(libraryDocuments.tenantId, ctx.tenantId),
          eq(libraryDocuments.id, input.id),
          isNull(libraryDocuments.deletedAt),
        ),
      )
      .limit(1);
    if (!document) throw new AppError('NOT_FOUND', 'That document was not found.');
    if (input.open) {
      await tx
        .insert(libraryDocumentEditors)
        .values({
          tenantId: ctx.tenantId,
          documentId: input.id,
          userId: ctx.userId,
          until: EDITING_TTL,
        })
        .onConflictDoUpdate({
          target: [
            libraryDocumentEditors.tenantId,
            libraryDocumentEditors.documentId,
            libraryDocumentEditors.userId,
          ],
          set: { until: EDITING_TTL },
        });
    } else {
      await tx
        .delete(libraryDocumentEditors)
        .where(
          and(
            eq(libraryDocumentEditors.tenantId, ctx.tenantId),
            eq(libraryDocumentEditors.documentId, input.id),
            eq(libraryDocumentEditors.userId, ctx.userId),
          ),
        );
    }
    return { others: await otherEditors(tx, ctx, input.id) };
  });
}

async function otherEditors(tx: Tx, ctx: TenantContext, id: string): Promise<string[]> {
  const rows = await tx
    .select({ name: users.fullName })
    .from(libraryDocumentEditors)
    .leftJoin(users, eq(users.id, libraryDocumentEditors.userId))
    .where(
      and(
        eq(libraryDocumentEditors.tenantId, ctx.tenantId),
        eq(libraryDocumentEditors.documentId, id),
        ne(libraryDocumentEditors.userId, ctx.userId),
        gt(libraryDocumentEditors.until, sql`now()`),
      ),
    );
  return rows.map((row) => row.name ?? 'Someone').sort();
}

export async function getDownloadUrl(
  ctx: TenantContext,
  input: { id: string; version?: number },
): Promise<{ url: string }> {
  requirePermission(ctx, 'files.view');
  const file = await withRls(ctx, async (tx) => {
    const [document] = await tx
      .select({
        name: libraryDocuments.name,
        extension: libraryDocuments.extension,
        version: libraryDocuments.version,
      })
      .from(libraryDocuments)
      .where(
        and(
          eq(libraryDocuments.tenantId, ctx.tenantId),
          eq(libraryDocuments.id, input.id),
          isNull(libraryDocuments.deletedAt),
        ),
      )
      .limit(1);
    if (!document) throw new AppError('NOT_FOUND', 'That document was not found.');
    const version = input.version ?? document.version;
    const [stored] = await tx
      .select({ storagePath: libraryDocumentVersions.storagePath })
      .from(libraryDocumentVersions)
      .where(
        and(
          eq(libraryDocumentVersions.tenantId, ctx.tenantId),
          eq(libraryDocumentVersions.documentId, input.id),
          eq(libraryDocumentVersions.version, version),
        ),
      )
      .limit(1);
    if (!stored) throw new AppError('NOT_FOUND', 'That version was not found.');
    await audit(tx, ctx, {
      action: 'download',
      entityType: 'library_document',
      entityId: input.id,
      context: { version },
    });
    const suffix = version === document.version ? '' : ` (version ${version})`;
    return {
      path: stored.storagePath,
      fileName: `${document.name}${suffix}.${document.extension}`,
    };
  });
  return { url: await createDownloadUrl(file.path, file.fileName) };
}

/** The largest PDF MeroAI reads whole: it is sent to the model inside the request. */
export const MEROAI_MAX_PDF_BYTES = 12 * 1024 * 1024;

/**
 * A document for MeroAI (ADR-112): its name and format, and for a PDF its current bytes, which
 * the model reads itself (scanned pages and tables included). Reading the bytes is audited as a
 * download. Word, Excel and PowerPoint documents are read in the editor instead, as they stand
 * on screen, unsaved changes included, so their bytes are never fetched here.
 */
export async function readDocumentForMeroAI(
  ctx: TenantContext,
  id: string,
): Promise<{ name: string; extension: DocumentExtension; bytes: Buffer | null }> {
  requirePermission(ctx, 'files.view');
  const document = await withRls(ctx, async (tx) => {
    const [row] = await tx
      .select({
        name: libraryDocuments.name,
        extension: libraryDocuments.extension,
        version: libraryDocuments.version,
        sizeBytes: libraryDocuments.sizeBytes,
        storagePath: libraryDocuments.storagePath,
      })
      .from(libraryDocuments)
      .where(
        and(
          eq(libraryDocuments.tenantId, ctx.tenantId),
          eq(libraryDocuments.id, id),
          isNull(libraryDocuments.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw new AppError('NOT_FOUND', 'That document was not found.');
    const extension = row.extension as DocumentExtension;
    if (extension === 'pdf') {
      if (row.sizeBytes > MEROAI_MAX_PDF_BYTES) {
        throw new AppError(
          'VALIDATION',
          'This PDF is over 12 MB, which is more than MeroAI can read at once.',
        );
      }
      await audit(tx, ctx, {
        action: 'download',
        entityType: 'library_document',
        entityId: id,
        context: { version: row.version, via: 'meroai' },
      });
    }
    return { ...row, extension };
  });
  if (document.extension !== 'pdf') {
    return { name: document.name, extension: document.extension, bytes: null };
  }
  const bytes = await readObject(document.storagePath);
  if (!bytes) throw new AppError('NOT_FOUND', 'That document’s file could not be read.');
  return { name: document.name, extension: document.extension, bytes };
}
