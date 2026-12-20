import 'server-only';

import { and, eq, isNull } from 'drizzle-orm';

import { calendarFeeds } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { audit } from '@/server/audit';
import { hasPermission, type TenantContext } from '@/server/context';
import { createLinkToken } from '@/server/crypto';
import { serverEnv } from '@/server/env';
import { withRls } from '@/server/db/with-rls';

/** The address a calendar app subscribes to. The token is shown once and never stored. */
export function calendarFeedUrl(token: string): string {
  return `${serverEnv().APP_URL}/api/calendar/${token}.ics`;
}

function assertHasSomethingToShow(ctx: TenantContext) {
  if (!hasPermission(ctx, 'tasks.view') && !hasPermission(ctx, 'rosters.view')) {
    throw new AppError('FORBIDDEN', 'There are no tasks or shifts to put in a calendar.');
  }
}

/**
 * Makes the person a new private calendar link (ADR-117), replacing any they had: the old address
 * stops working at once. Returns the address, which is shown only this once.
 */
export async function createCalendarFeed(ctx: TenantContext): Promise<{ url: string }> {
  assertHasSomethingToShow(ctx);
  const { token, hash } = createLinkToken();
  await withRls(ctx, async (tx) => {
    await tx
      .update(calendarFeeds)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(calendarFeeds.tenantId, ctx.tenantId),
          eq(calendarFeeds.userId, ctx.userId),
          isNull(calendarFeeds.revokedAt),
        ),
      );
    const [feed] = await tx
      .insert(calendarFeeds)
      .values({ tenantId: ctx.tenantId, userId: ctx.userId, tokenHash: hash })
      .returning({ id: calendarFeeds.id });
    if (!feed) throw new AppError('INTERNAL', 'Could not make the calendar link.');
    await audit(tx, ctx, { action: 'create', entityType: 'calendar_feed', entityId: feed.id });
  });
  return { url: calendarFeedUrl(token) };
}

/** Turns the person's calendar link off. Calendars subscribed to it stop updating. */
export async function revokeCalendarFeed(ctx: TenantContext): Promise<{ ok: true }> {
  await withRls(ctx, async (tx) => {
    const revoked = await tx
      .update(calendarFeeds)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(calendarFeeds.tenantId, ctx.tenantId),
          eq(calendarFeeds.userId, ctx.userId),
          isNull(calendarFeeds.revokedAt),
        ),
      )
      .returning({ id: calendarFeeds.id });
    for (const feed of revoked) {
      await audit(tx, ctx, {
        action: 'update',
        entityType: 'calendar_feed',
        entityId: feed.id,
        changes: { revokedAt: [null, 'now'] },
      });
    }
  });
  return { ok: true };
}
