import 'server-only';

import { duplicateDismissals } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { audit } from '@/server/audit';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import type { DismissDuplicateInput } from './schemas';

/** Marks two records as not the same, so Find and merge duplicates stops offering the pair. */
export async function dismissDuplicate(
  ctx: TenantContext,
  input: DismissDuplicateInput,
): Promise<{ ok: true }> {
  requirePermission(ctx, input.kind === 'contact' ? 'contacts.merge' : 'organizations.merge');
  if (input.firstId === input.secondId) {
    throw new AppError('VALIDATION', 'Choose two different records.');
  }
  const [firstId, secondId] = [input.firstId, input.secondId].sort() as [string, string];
  return withRls(ctx, async (tx) => {
    const [row] = await tx
      .insert(duplicateDismissals)
      .values({
        tenantId: ctx.tenantId,
        kind: input.kind,
        firstId,
        secondId,
        dismissedBy: ctx.userId,
      })
      .onConflictDoNothing()
      .returning({ id: duplicateDismissals.id });
    if (row) {
      await audit(tx, ctx, {
        action: 'create',
        entityType: 'duplicate_dismissal',
        entityId: row.id,
        context: { kind: input.kind, firstId, secondId },
      });
    }
    return { ok: true as const };
  });
}
