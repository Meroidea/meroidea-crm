import 'server-only';

import { and, count, eq, inArray } from 'drizzle-orm';

import { tenantMemberships, tenants } from '@/db/schema';
import { AppError } from '@/lib/errors';
import type { TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

/*
 * Seats (ADR-113): how many people may hold a login in a business. The platform owner sets the
 * limit; the database enforces it (`tenant_memberships_seats`), counting active and invited
 * logins and never a platform owner's support seat. The checks here only give a clear message
 * before trying, and turn the database's refusal into the same message.
 */

export type SeatUsage = { used: number; limit: number | null };

export async function getSeatUsage(ctx: TenantContext): Promise<SeatUsage> {
  return withRls(ctx, async (tx) => {
    const [[tenant], [usage]] = await Promise.all([
      tx
        .select({ limit: tenants.seatLimit })
        .from(tenants)
        .where(eq(tenants.id, ctx.tenantId))
        .limit(1),
      tx
        .select({ used: count() })
        .from(tenantMemberships)
        .where(
          and(
            eq(tenantMemberships.tenantId, ctx.tenantId),
            inArray(tenantMemberships.status, ['active', 'invited']),
            eq(tenantMemberships.isSupport, false),
          ),
        ),
    ]);
    return { used: usage?.used ?? 0, limit: tenant?.limit ?? null };
  });
}

export function seatsFullError(limit: number | null): AppError {
  return new AppError(
    'CONFLICT',
    limit === null
      ? 'Your business has no seats left. Switch off a login you no longer need, or ask Meroidea for more seats.'
      : `Your business is using all ${limit} of its seats. Switch off a login you no longer need, or ask Meroidea for more seats.`,
  );
}

/** Refuses before any login is made when every seat is taken. */
export async function assertSeatAvailable(ctx: TenantContext): Promise<void> {
  const usage = await getSeatUsage(ctx);
  if (usage.limit !== null && usage.used >= usage.limit) throw seatsFullError(usage.limit);
}

/** True when the database refused a login because the business's seats are all taken. */
export function isSeatLimitError(error: unknown): boolean {
  for (let cause = error, depth = 0; cause && depth < 5; depth++) {
    if (cause instanceof Error && cause.message.includes('seat_limit_reached')) return true;
    cause = (cause as { cause?: unknown }).cause;
  }
  return false;
}
