import 'server-only';

import { sql } from 'drizzle-orm';

import { adminDb } from '@/server/db/admin';
import { removeObjects } from '@/server/storage';

/**
 * Files sent to storage for a checklist (ADR-106) or a staff file (ADR-133) but never finished: the browser uploaded with
 * its ticket and the finish step never ran, or refused the file and could not delete it. Nothing
 * points at them, so nobody can reach them, but they still hold personal data, so the daily
 * sweep removes them. Only paths shaped like the ones the two upload steps issue are touched,
 * only when no document row (removed ones included) names them, and only a day after they
 * arrived, long after an upload link has expired. Privileged, so it runs only from the
 * scheduler's route; it reads storage's own table, as deleting a business does.
 */
export const ABANDONED_UPLOAD_HOURS = 24;

const RECORD_PATH =
  '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(contacts|staff)/' +
  '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/' +
  '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.[a-z]{3,4}$';

export async function removeAbandonedUploads(
  now = new Date(),
  limit = 1000,
): Promise<{ removed: number }> {
  const cutoff = new Date(now.getTime() - ABANDONED_UPLOAD_HOURS * 3_600_000);
  const rows = (await adminDb().execute(sql`
    select o.name from storage.objects o
    where o.bucket_id = 'documents'
      and o.name ~ ${RECORD_PATH}
      and o.created_at < ${cutoff.toISOString()}::timestamptz
      and not exists (select 1 from public.documents d where d.storage_path = o.name)
      and not exists (select 1 from public.employee_documents s where s.storage_path = o.name)
    order by o.created_at
    limit ${limit}`)) as unknown as { name: string }[];
  if (rows.length === 0) return { removed: 0 };
  return { removed: await removeObjects(rows.map((row) => row.name)) };
}
