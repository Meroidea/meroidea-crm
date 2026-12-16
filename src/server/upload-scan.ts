import 'server-only';

import { AppError } from '@/lib/errors';
import { scanFile } from '@/lib/file-scan';
import { audit } from '@/server/audit';
import type { TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';
import { removeObject } from '@/server/storage';

/**
 * Runs the upload threat scan (ADR-109) on a file that has just arrived and passed its type and
 * size checks. A file that fails is deleted from storage, recorded in the business's audit log
 * when a signed-in person sent it (the check that failed, never the file or its name), and
 * refused with a message that says why.
 *
 * `remove: false` is for callers that have not stored the bytes, or that must not delete them.
 */
export async function refuseUnsafeUpload(input: {
  bytes: Uint8Array;
  /** The file's extension or media type, as already decided from its leading bytes. */
  type: string;
  /** Where the bytes are stored; deleted when the file is refused. */
  path?: string;
  /** What was being uploaded, for the audit row: "library_document", "document", … */
  area: string;
  ctx?: TenantContext;
  /** True when a saved record already names this path: then the file is refused but kept. */
  isRecorded?: () => Promise<boolean>;
}): Promise<void> {
  const verdict = scanFile(input.bytes, input.type);
  if (verdict.safe) return;
  if (input.path && !(await input.isRecorded?.())) await removeObject(input.path);
  if (input.ctx) {
    const ctx = input.ctx;
    await withRls(ctx, (tx) =>
      audit(tx, ctx, {
        action: 'block_upload',
        entityType: input.area,
        entityId: null,
        context: { threat: verdict.threat },
      }),
    ).catch(() => undefined);
  } else {
    // Public uploads have no person to credit; the log line carries no name, path or content.
    console.warn('[upload-scan] blocked', { area: input.area, threat: verdict.threat });
  }
  throw new AppError('VALIDATION', verdict.message);
}
