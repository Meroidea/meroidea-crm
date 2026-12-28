import 'server-only';

import { and, count, desc, eq, isNull, sql } from 'drizzle-orm';

import { notifications } from '@/db/schema';
import type { TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

export type NotificationRow = {
  id: string;
  type: string;
  title: string;
  body: string | null;
  url: string | null;
  readAt: Date | null;
  createdAt: Date;
};

/** The signed-in person's unread notices (RLS shows nobody else's). */
export async function countUnread(ctx: TenantContext): Promise<number> {
  const [row] = await withRls(ctx, (tx) =>
    tx
      .select({ total: count() })
      .from(notifications)
      .where(
        and(
          eq(notifications.tenantId, ctx.tenantId),
          eq(notifications.userId, ctx.userId),
          isNull(notifications.readAt),
        ),
      ),
  );
  return row?.total ?? 0;
}

/** The person's own notices, newest first, with every unread one ahead of those already read. */
export async function listNotifications(
  ctx: TenantContext,
  limit = 100,
): Promise<NotificationRow[]> {
  return withRls(ctx, (tx) =>
    tx
      .select({
        id: notifications.id,
        type: notifications.type,
        title: notifications.title,
        body: notifications.body,
        url: notifications.url,
        readAt: notifications.readAt,
        createdAt: notifications.createdAt,
      })
      .from(notifications)
      .where(and(eq(notifications.tenantId, ctx.tenantId), eq(notifications.userId, ctx.userId)))
      .orderBy(sql`${notifications.readAt} is not null`, desc(notifications.createdAt))
      .limit(limit),
  );
}

/** Unread notices that features were switched on, shown on the dashboard until dismissed. */
export async function listUnreadFeatureNotices(
  ctx: TenantContext,
): Promise<Pick<NotificationRow, 'id' | 'title' | 'body' | 'url'>[]> {
  return withRls(ctx, (tx) =>
    tx
      .select({
        id: notifications.id,
        title: notifications.title,
        body: notifications.body,
        url: notifications.url,
      })
      .from(notifications)
      .where(
        and(
          eq(notifications.tenantId, ctx.tenantId),
          eq(notifications.userId, ctx.userId),
          eq(notifications.type, 'features_enabled'),
          isNull(notifications.readAt),
        ),
      )
      .orderBy(desc(notifications.createdAt))
      .limit(5),
  );
}
