import 'server-only';

import { and, asc, desc, eq, ilike, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { libraryDocuments, libraryDocumentVersions, users } from '@/db/schema';
import { likePattern } from '@/lib/cursor';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import type { DocumentExtension } from './formats';
import type { BinFilters, DocumentFilters } from './schemas';
import type { BinRow, DocumentDetail, DocumentRow } from './types';

const columns = {
  id: libraryDocuments.id,
  name: libraryDocuments.name,
  extension: libraryDocuments.extension,
  sizeBytes: libraryDocuments.sizeBytes,
  folder: libraryDocuments.folder,
  version: libraryDocuments.version,
  updatedAt: libraryDocuments.updatedAt,
  updatedByName: users.fullName,
};

const live = (ctx: TenantContext) =>
  and(eq(libraryDocuments.tenantId, ctx.tenantId), isNull(libraryDocuments.deletedAt));

const typed = <T extends { extension: string }>(row: T) => ({
  ...row,
  extension: row.extension as DocumentExtension,
});

export const DOCUMENT_PAGE_SIZE = 100;

const cursorSchema = z.object({ u: z.boolean(), f: z.string(), n: z.string(), id: z.uuid() });
type DocumentCursor = z.infer<typeof cursorSchema>;

const encodeDocumentCursor = (row: DocumentRow) =>
  Buffer.from(
    JSON.stringify({
      u: row.folder === null,
      f: row.folder ?? '',
      n: row.name,
      id: row.id,
    } satisfies DocumentCursor),
  ).toString('base64url');

function decodeDocumentCursor(raw: string | undefined): DocumentCursor | null {
  if (!raw) return null;
  try {
    const parsed = cursorSchema.safeParse(JSON.parse(Buffer.from(raw, 'base64url').toString()));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** By folder then name, a page at a time, so no document is silently out of reach. */
export async function listDocuments(
  ctx: TenantContext,
  filters: DocumentFilters,
): Promise<{ items: DocumentRow[]; nextCursor: string | null }> {
  requirePermission(ctx, 'files.view');
  const where: (SQL | undefined)[] = [live(ctx)];
  if (filters.q) where.push(ilike(libraryDocuments.name, likePattern(filters.q)));
  if (filters.type) where.push(eq(libraryDocuments.extension, filters.type));
  if (filters.folder) where.push(eq(libraryDocuments.folder, filters.folder));
  // Documents outside a folder come last, as they did before paging.
  const unfiled = sql`(${libraryDocuments.folder} is null)`;
  const folder = sql`coalesce(${libraryDocuments.folder}, '')`;
  const cursor = decodeDocumentCursor(filters.cursor);
  if (cursor) {
    where.push(
      sql`(${unfiled}, ${folder}, ${libraryDocuments.name}, ${libraryDocuments.id})
        > (${cursor.u}, ${cursor.f}, ${cursor.n}, ${cursor.id}::uuid)`,
    );
  }
  const rows = await withRls(ctx, (tx) =>
    tx
      .select(columns)
      .from(libraryDocuments)
      .leftJoin(users, eq(users.id, libraryDocuments.updatedBy))
      .where(and(...where))
      .orderBy(asc(unfiled), asc(folder), asc(libraryDocuments.name), asc(libraryDocuments.id))
      .limit(DOCUMENT_PAGE_SIZE + 1),
  );
  const items = rows.slice(0, DOCUMENT_PAGE_SIZE).map(typed);
  const last = items.at(-1);
  return {
    items,
    nextCursor: rows.length > DOCUMENT_PAGE_SIZE && last ? encodeDocumentCursor(last) : null,
  };
}

export async function listFolders(ctx: TenantContext): Promise<string[]> {
  requirePermission(ctx, 'files.view');
  const rows = await withRls(ctx, (tx) =>
    tx
      .selectDistinct({ folder: libraryDocuments.folder })
      .from(libraryDocuments)
      .where(and(live(ctx), isNotNull(libraryDocuments.folder)))
      .orderBy(asc(libraryDocuments.folder)),
  );
  return rows.flatMap((row) => (row.folder ? [row.folder] : []));
}

export async function getDocument(ctx: TenantContext, id: string): Promise<DocumentDetail | null> {
  requirePermission(ctx, 'files.view');
  return withRls(ctx, async (tx) => {
    const [row] = await tx
      .select(columns)
      .from(libraryDocuments)
      .leftJoin(users, eq(users.id, libraryDocuments.updatedBy))
      .where(and(live(ctx), eq(libraryDocuments.id, id)))
      .limit(1);
    if (!row) return null;
    const versions = await tx
      .select({
        version: libraryDocumentVersions.version,
        sizeBytes: libraryDocumentVersions.sizeBytes,
        createdAt: libraryDocumentVersions.createdAt,
        createdByName: users.fullName,
      })
      .from(libraryDocumentVersions)
      .leftJoin(users, eq(users.id, libraryDocumentVersions.createdBy))
      .where(
        and(
          eq(libraryDocumentVersions.tenantId, ctx.tenantId),
          eq(libraryDocumentVersions.documentId, id),
        ),
      )
      .orderBy(desc(libraryDocumentVersions.version));
    return { ...typed(row), versions };
  });
}

export const BIN_PAGE_SIZE = 50;

const binCursorSchema = z.object({ t: z.iso.datetime(), id: z.uuid() });

function decodeBinCursor(raw: string | undefined): z.infer<typeof binCursorSchema> | null {
  if (!raw) return null;
  try {
    const parsed = binCursorSchema.safeParse(JSON.parse(Buffer.from(raw, 'base64url').toString()));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * The Bin (ADR-110): documents deleted in the last 30 days, newest first, or ("removed") the
 * record of those whose files were removed for good. Names and who deleted them are for
 * files.manage, in RLS as well as here; nothing here opens a file.
 */
export async function listBin(
  ctx: TenantContext,
  filters: BinFilters,
): Promise<{ items: BinRow[]; nextCursor: string | null }> {
  requirePermission(ctx, 'files.manage');
  const removed = filters.view === 'removed';
  const at = removed ? libraryDocuments.purgedAt : libraryDocuments.deletedAt;
  const where: (SQL | undefined)[] = [
    eq(libraryDocuments.tenantId, ctx.tenantId),
    isNotNull(libraryDocuments.deletedAt),
    removed ? isNotNull(libraryDocuments.purgedAt) : isNull(libraryDocuments.purgedAt),
  ];
  const cursor = decodeBinCursor(filters.cursor);
  if (cursor) {
    where.push(
      sql`(${at}, ${libraryDocuments.id}) < (${cursor.t}::timestamptz, ${cursor.id}::uuid)`,
    );
  }
  const rows = await withRls(ctx, (tx) =>
    tx
      .select({
        id: libraryDocuments.id,
        name: libraryDocuments.name,
        extension: libraryDocuments.extension,
        sizeBytes: libraryDocuments.sizeBytes,
        folder: libraryDocuments.folder,
        deletedAt: libraryDocuments.deletedAt,
        deletedByName: users.fullName,
        purgedAt: libraryDocuments.purgedAt,
        // Microseconds, as stored: a millisecond cursor could skip a row deleted in the same ms.
        cursorAt: sql<string>`to_char(${at} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      })
      .from(libraryDocuments)
      .leftJoin(users, eq(users.id, libraryDocuments.deletedBy))
      .where(and(...where))
      .orderBy(desc(at), desc(libraryDocuments.id))
      .limit(BIN_PAGE_SIZE + 1),
  );
  const page = rows.slice(0, BIN_PAGE_SIZE);
  const items = page.flatMap(
    ({ id, name, extension, sizeBytes, folder, deletedAt, deletedByName, purgedAt }) =>
      deletedAt
        ? [typed({ id, name, extension, sizeBytes, folder, deletedAt, deletedByName, purgedAt })]
        : [],
  );
  const last = page.at(-1);
  return {
    items,
    nextCursor:
      rows.length > BIN_PAGE_SIZE && last
        ? Buffer.from(JSON.stringify({ t: last.cursorAt, id: last.id })).toString('base64url')
        : null,
  };
}

/** How many documents are in the Bin, for the link on the Documents page. */
export async function countBin(ctx: TenantContext): Promise<number> {
  requirePermission(ctx, 'files.manage');
  const [row] = await withRls(ctx, (tx) =>
    tx
      .select({ count: sql<number>`count(*)::int` })
      .from(libraryDocuments)
      .where(
        and(
          eq(libraryDocuments.tenantId, ctx.tenantId),
          isNotNull(libraryDocuments.deletedAt),
          isNull(libraryDocuments.purgedAt),
        ),
      ),
  );
  return row?.count ?? 0;
}
