import 'server-only';

import { and, isNotNull, isNull, sql } from 'drizzle-orm';

import { auditLogs, libraryDocuments } from '@/db/schema';
import { adminDb } from '@/server/db/admin';
import { removeObjects } from '@/server/storage';

import { BIN_DAYS } from './bin';

/**
 * The daily sweep (cron, ADR-110): every business's documents that have been in the Bin for more
 * than 30 days have their files removed for good. The row stays as the record of what was
 * deleted, by whom and when. Privileged, so it runs only from the scheduler's route; each
 * document writes a system audit row. The database's clock decides, in `app.library_bin_purge`.
 */
export async function purgeExpiredDocumentBin(
  limit = 500,
): Promise<{ removed: number; files: number }> {
  const db = adminDb();
  const expired = await db
    .select({ tenantId: libraryDocuments.tenantId, id: libraryDocuments.id })
    .from(libraryDocuments)
    .where(
      and(
        isNotNull(libraryDocuments.deletedAt),
        isNull(libraryDocuments.purgedAt),
        sql`${libraryDocuments.deletedAt} <= now() - make_interval(days => ${BIN_DAYS})`,
      ),
    )
    .limit(limit);
  let removed = 0;
  let files = 0;
  for (const document of expired) {
    const paths = await db.transaction(async (tx) => {
      const rows = (await tx.execute(
        sql`select path from app.library_bin_purge(${document.tenantId}::uuid, ${document.id}::uuid) as path`,
      )) as unknown as { path: string }[];
      await tx.insert(auditLogs).values({
        tenantId: document.tenantId,
        actorUserId: null,
        actorType: 'system',
        action: 'delete',
        entityType: 'library_document',
        entityId: document.id,
        context: { permanent: true, bin: 'expired', files: rows.length },
      });
      return rows.map((row) => row.path);
    });
    removed += 1;
    // After the commit, so a failed transaction never leaves a document without its files.
    if (paths.length > 0) files += await removeObjects(paths);
  }
  return { removed, files };
}
