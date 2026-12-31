import type { Metadata } from 'next';

import { PageHeader } from '@/components/data/page-header';
import { addDaysToDate, mondayOf, zonedToday } from '@/lib/dates';
import { formatDateTime } from '@/lib/format';
import { CalendarBoard } from '@/modules/calendar/components/calendar-board';
import { CalendarSubscribe } from '@/modules/calendar/components/calendar-subscribe';
import { listShareOptions, loadCalendar } from '@/modules/calendar/entries-query';
import { feedIncludes } from '@/modules/calendar/feed-includes';
import { getMyCalendarFeed } from '@/modules/calendar/queries';
import { addMonthsToDate } from '@/modules/calendar/repeat';
import { calendarParamsSchema } from '@/modules/calendar/schemas';
import { hasPermission, requirePageAccess, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Calendar' };

/** Whole weeks, Monday to Sunday, that cover a month. */
function weeksOf(firstDay: string): string[] {
  const lastDay = addDaysToDate(addMonthsToDate(firstDay, 1), -1);
  const days: string[] = [];
  for (let day = mondayOf(firstDay); day <= lastDay || days.length % 7 !== 0;) {
    days.push(day);
    day = addDaysToDate(day, 1);
  }
  return days;
}

export default async function CalendarPage({ searchParams }: PageProps<'/calendar'>) {
  const ctx = await requireTenantContext();
  requirePageAccess(ctx, 'calendar.view');
  const includes = feedIncludes(ctx);
  const params = calendarParamsSchema.parse(await searchParams);
  const today = zonedToday(ctx.tenant.timezone);
  const month = params.month ?? (params.day ?? today).slice(0, 7);
  const firstDay = `${month}-01`;
  const days = weeksOf(firstDay);

  const [calendar, share, feed] = await Promise.all([
    loadCalendar(ctx, days[0]!, days.at(-1)!),
    listShareOptions(ctx),
    getMyCalendarFeed(ctx),
  ]);

  return (
    <div className="flex w-full flex-col gap-5">
      <PageHeader
        title="Calendar"
        description="Your dates, the ones shared with you, and what is already planned for you."
        actions={
          includes && (
            <CalendarSubscribe
              includes={includes}
              feed={
                feed && {
                  created: formatDateTime(ctx, feed.createdAt),
                  lastRead: feed.lastFetchedAt ? formatDateTime(ctx, feed.lastFetchedAt) : null,
                }
              }
            />
          )
        }
      />
      <CalendarBoard
        view={params.view ?? 'month'}
        month={month}
        monthLabel={new Intl.DateTimeFormat('en-AU', {
          timeZone: 'UTC',
          month: 'long',
          year: 'numeric',
        }).format(new Date(`${firstDay}T00:00:00Z`))}
        previousMonth={addMonthsToDate(firstDay, -1).slice(0, 7)}
        nextMonth={addMonthsToDate(firstDay, 1).slice(0, 7)}
        days={days}
        today={today}
        openDay={params.day ?? null}
        items={calendar.items}
        entries={calendar.entries}
        isVisiting={ctx.isSupport}
        canCreate={hasPermission(ctx, 'calendar.create') && !ctx.isSupport}
        canManage={hasPermission(ctx, 'calendar.manage')}
        share={share}
      />
    </div>
  );
}
