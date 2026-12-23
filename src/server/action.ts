import 'server-only';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import type { z } from 'zod';

import { AppError, isExpectedActionError, toActionError, type ActionResult } from '@/lib/errors';
import type { PermissionKey } from '@/lib/permissions/catalog';
import { runPendingAutomations } from '@/modules/automations/runner';
import { drainWebhookDeliveries } from '@/modules/webhooks/outbound';
import {
  getTenantContext,
  requirePermission,
  workspaceClosedReason,
  type TenantContext,
} from '@/server/context';

type ActionOptions<S extends z.ZodType> = {
  /** Checked at any scope here; the service checks the record's scope. */
  permission: PermissionKey | null;
  input: S;
  revalidate?: string[];
  /** Only reads (a search as someone types): nothing can have started an automation. */
  readOnly?: boolean;
};

/**
 * Server Actions are public HTTP endpoints, so every one goes through this wrapper:
 * authenticate → tenant context → permission → Zod parse → service → map errors
 * (docs/architecture.md §3). The service owns scope, business rules, transaction and audit.
 */
export function authedAction<S extends z.ZodType, T>(
  options: ActionOptions<S>,
  handler: (ctx: TenantContext, input: z.infer<S>) => Promise<T>,
): (raw: unknown) => Promise<ActionResult<T>> {
  return async (raw: unknown) => {
    try {
      const ctx = await getTenantContext();
      if (!ctx) throw new AppError('UNAUTHENTICATED', 'Please sign in again.');
      const closed = workspaceClosedReason(ctx);
      if (closed === 'suspended') throw new AppError('FORBIDDEN', 'This workspace is suspended.');
      if (closed === 'awaiting_agreement') {
        throw new AppError('FORBIDDEN', 'The service agreement has not been accepted yet.');
      }
      if (closed === 'under_age') {
        throw new AppError('FORBIDDEN', 'You are not old enough to use this workspace.');
      }
      if (closed) {
        throw new AppError('FORBIDDEN', 'Give your date of birth first. Reload the page to do so.');
      }
      if (options.permission) requirePermission(ctx, options.permission);
      const input = options.input.parse(raw);
      const data = await handler(ctx, input);
      for (const path of options.revalidate ?? []) revalidatePath(path, 'layout');
      // A change may have started automations (ADR-114) and queued webhooks (ADR-117): run
      // them once the answer is sent. Automations first, since their changes queue webhooks too.
      if (!options.readOnly) {
        const tenantId = ctx.tenantId;
        after(async () => {
          await runPendingAutomations(tenantId).catch(() => undefined);
          await drainWebhookDeliveries({ tenantId, limit: 10 }).catch(() => undefined);
        });
      }
      return { ok: true, data };
    } catch (error) {
      // Driver errors echo query parameters (personal data): log only the kind of failure.
      if (!isExpectedActionError(error)) console.error('[action] failed', describeError(error));
      return { ok: false, error: toActionError(error) };
    }
  };
}

function describeError(error: unknown): Record<string, unknown> {
  if (!(error instanceof Error)) return { type: typeof error };
  const cause = (error as { cause?: { code?: unknown; constraint_name?: unknown } }).cause;
  return { name: error.name, code: cause?.code, constraint: cause?.constraint_name };
}
