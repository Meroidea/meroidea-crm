import 'server-only';

import { and, eq, isNull, sql } from 'drizzle-orm';

import { calendarFeeds } from '@/db/schema';
import { instantToZoned, zonedDateTimeToInstant, zonedToday } from '@/lib/dates';
import { listMyShiftsForCalendar } from '@/modules/roster/queries';
import { listMyDatedTasks } from '@/modules/tasks/queries';
import {
  hasPermission,
  loadTenantContext,
  closedToBackgroundWork,
  type TenantContext,
} from '@/server/context';
import { hashLinkToken } from '@/server/crypto';
import { adminDb } from '@/server/db/admin';
import { serverEnv } from '@/server/env';
import { consumeRateLimit } from '@/server/rate-limit';

import { listEntriesForFeed } from './entries-query';
import { buildCalendar, type CalendarEvent } from './ical';

/** createLinkToken's 32 random bytes, base64url without padding. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

/** A calendar app polls every hour or so; this leaves room for several devices. */
const FETCHES_PER_HOUR = 60;

export type FeedResult = { kind: 'ok'; body: string } | { kind: 'not_found' } | { kind: 'busy' };

/**
 * The calendar feed a calendar app reads (ADR-117). It starts from the link's hash and nothing
 * else, then reads as the link's owner through the ordinary queries (RLS, permissions and feature
 * switches as when they are signed in). An unknown, revoked or closed link, a person who left, or
 * a business that is closed all get the same "not found".
 */
export async function calendarFeedFor(token: string): Promise<FeedResult> {
  if (!TOKEN_SHAPE.test(token)) return { kind: 'not_found' };
  const db = adminDb();
  const [feed] = await db
    .select({
      id: calendarFeeds.id,
      tenantId: calendarFeeds.tenantId,
      userId: calendarFeeds.userId,
      lastFetchedAt: calendarFeeds.lastFetchedAt,
    })
    .from(calendarFeeds)
    .where(and(eq(calendarFeeds.tokenHash, hashLinkToken(token)), isNull(calendarFeeds.revokedAt)))
    .limit(1);
  if (!feed) return { kind: 'not_found' };

  if (
    !(await consumeRateLimit({
      bucket: `calendar:${feed.id}`,
      subject: null,
      limit: FETCHES_PER_HOUR,
      windowSeconds: 3600,
    }))
  ) {
    return { kind: 'busy' };
  }

  const ctx = await loadTenantContext(
    { sub: feed.userId, role: 'authenticated' },
    feed.tenantId,
  ).catch(() => null);
  if (!ctx || ctx.tenantId !== feed.tenantId || ctx.isSupport || closedToBackgroundWork(ctx)) {
    return { kind: 'not_found' };
  }

  // Noted at most every ten minutes, so polling does not write on every read.
  await db.execute(sql`
    update calendar_feeds set last_fetched_at = now()
    where id = ${feed.id}
      and (last_fetched_at is null or last_fetched_at < now() - interval '10 minutes')`);

  return {
    kind: 'ok',
    body: buildCalendar({ name: calendarName(ctx), events: await events(ctx) }),
  };
}

function calendarName(ctx: TenantContext): string {
  return `${ctx.tenant.name} (Meroidea)`;
}

async function events(ctx: TenantContext): Promise<CalendarEvent[]> {
  const appUrl = serverEnv().APP_URL;
  const host = new URL(appUrl).host;
  const list: CalendarEvent[] = [];
  if (hasPermission(ctx, 'tasks.view')) {
    for (const task of await listMyDatedTasks(ctx)) {
      list.push({
        uid: `task-${task.id}@${host}`,
        kind: 'all_day',
        date: instantToZoned(ctx.tenant.timezone, task.dueAt).date,
        summary: task.priority === 'high' ? `High priority: ${task.title}` : task.title,
        description: 'A task in Meroidea.',
        url: `${appUrl}/my-day`,
      });
    }
  }
  if (hasPermission(ctx, 'rosters.view')) {
    for (const shift of await listMyShiftsForCalendar(ctx)) {
      list.push({
        uid: `shift-${shift.id}@${host}`,
        kind: 'timed',
        start: shift.startsAt,
        end: shift.endsAt,
        summary: `Shift at ${ctx.tenant.name}`,
        description: shift.breakMinutes > 0 ? `Break: ${shift.breakMinutes} minutes.` : undefined,
        url: `${appUrl}/roster`,
      });
    }
  }
  if (hasPermission(ctx, 'calendar.view')) {
    const zone = ctx.tenant.timezone;
    for (const { item, entry } of await listEntriesForFeed(ctx, zonedToday(zone))) {
      const shared = {
        uid: `${item.key}@${host}`,
        summary: item.title,
        location: entry.location ?? undefined,
        description: entry.note ?? undefined,
        url: `${appUrl}/calendar?day=${item.startsOn}`,
      };
      list.push(
        item.time
          ? {
              ...shared,
              kind: 'timed',
              start: zonedDateTimeToInstant(zone, item.startsOn, item.time.start),
              end: zonedDateTimeToInstant(zone, item.endsOn, item.time.end),
            }
          : { ...shared, kind: 'all_day', date: item.startsOn, endDate: item.endsOn },
      );
    }
  }
  return list;
}
