import 'server-only';

import { and, eq, isNull } from 'drizzle-orm';

import { calendarFeeds } from '@/db/schema';
import type { TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

export type MyCalendarFeed = { createdAt: Date; lastFetchedAt: Date | null } | null;

/** Whether the person has a live calendar link, and when a calendar last read it. */
export async function getMyCalendarFeed(ctx: TenantContext): Promise<MyCalendarFeed> {
  const [row] = await withRls(ctx, (tx) =>
    tx
      .select({ createdAt: calendarFeeds.createdAt, lastFetchedAt: calendarFeeds.lastFetchedAt })
      .from(calendarFeeds)
      .where(
        and(
          eq(calendarFeeds.tenantId, ctx.tenantId),
          eq(calendarFeeds.userId, ctx.userId),
          isNull(calendarFeeds.revokedAt),
        ),
      )
      .limit(1),
  );
  return row ?? null;
}
