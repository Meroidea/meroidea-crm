import {
  AlarmClock,
  CalendarCheck2,
  CalendarDays,
  CircleCheckBig,
  Inbox,
  Clock,
} from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { PageHeader } from '@/components/data/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { zonedToday } from '@/lib/dates';
import { formatCalendarDate, formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { CalendarSubscribe } from '@/modules/calendar/components/calendar-subscribe';
import { TodayOnCalendar } from '@/modules/calendar/components/today-on-calendar';
import { listTodayOnCalendar } from '@/modules/calendar/entries-query';
import { feedIncludes } from '@/modules/calendar/feed-includes';
import { getMyCalendarFeed } from '@/modules/calendar/queries';
import { listQuietDeals } from '@/modules/reports/queries';
import { listMyUpcomingShifts, type UpcomingShift } from '@/modules/roster/queries';
import { TaskList } from '@/modules/tasks/components/task-list';
import { TaskQuickAdd } from '@/modules/tasks/components/task-quick-add';
import { getMyDay } from '@/modules/tasks/queries';
import { hasPermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'My Day' };

function Section({
  icon: Icon,
  title,
  count,
  tone,
  children,
}: {
  icon: typeof Inbox;
  title: string;
  count: number;
  tone: 'destructive' | 'primary' | 'muted';
  children: ReactNode;
}) {
  const toneClass = {
    destructive: 'bg-destructive/10 text-destructive-text',
    primary: 'bg-accent text-accent-foreground',
    muted: 'bg-muted text-muted-foreground',
  }[tone];
  return (
    <Card>
      <CardHeader className="flex flex-row items-center gap-2">
        <span className={`flex size-7 items-center justify-center rounded-lg ${toneClass}`}>
          <Icon aria-hidden className="size-4" />
        </span>
        <CardTitle className="flex-1">{title}</CardTitle>
        <span className="text-sm text-muted-foreground tabular-nums">{count}</span>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

type QuietDeal = Awaited<ReturnType<typeof listQuietDeals>>[number];

function QuietDeals({ deals }: { deals: QuietDeal[] }) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center gap-2">
        <span className="flex size-7 items-center justify-center rounded-lg bg-warning text-warning-text">
          <Clock aria-hidden className="size-4" />
        </span>
        <CardTitle>No recent activity</CardTitle>
      </CardHeader>
      <CardContent>
        {deals.length === 0 ? (
          <p className="text-sm text-muted-foreground">Every open deal has recent activity.</p>
        ) : (
          <ul className="flex flex-col divide-y">
            {deals.map((deal) => (
              <li key={deal.id} className="py-2.5">
                <Link href={`/opportunities/${deal.id}`} className="block hover:text-primary">
                  <span className="block truncate text-sm font-medium">{deal.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {deal.contactName}, {deal.stageName}, no activity for {deal.days} days
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function Shifts({ shifts, today }: { shifts: UpcomingShift[]; today: string }) {
  return (
    <Section icon={CalendarDays} title="Next shifts" count={shifts.length} tone="primary">
      {shifts.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No shifts coming up yet. They appear here as soon as the roster is published.
        </p>
      ) : (
        <ul className="flex flex-col divide-y">
          {shifts.map((shift) => (
            <li key={shift.id} className="flex items-center justify-between gap-2 py-2.5 text-sm">
              <span className="font-medium">
                {shift.date === today ? 'Today' : formatCalendarDate(shift.date)}
              </span>
              <span className="tabular-nums">
                {shift.startTime}–{shift.endTime}
                {shift.overnight && ' (next day)'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export default async function MyDayPage() {
  const ctx = await requireTenantContext();
  const canManageTasks = hasPermission(ctx, 'tasks.manage');
  const now = new Intl.DateTimeFormat('en-AU', {
    timeZone: ctx.tenant.timezone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date());
  const seesShifts = hasPermission(ctx, 'rosters.view');
  const includes = feedIncludes(ctx);
  const today = zonedToday(ctx.tenant.timezone);
  const seesCalendar = hasPermission(ctx, 'calendar.view');
  // Deals going quiet only for someone who can see deals: a business without opportunities, or
  // a role without them, gets no card rather than a false "all is well".
  const quietDeals = hasPermission(ctx, 'opportunities.view') ? listQuietDeals(ctx) : null;

  // My Day is in every business (ADR-118). Without tasks it shows what else is the person's day.
  if (!hasPermission(ctx, 'tasks.view')) {
    const [quiet, shifts, dates, feed] = await Promise.all([
      quietDeals,
      seesShifts ? listMyUpcomingShifts(ctx, 7) : [],
      listTodayOnCalendar(ctx, today),
      includes ? getMyCalendarFeed(ctx) : null,
    ]);
    return (
      <div className="flex w-full max-w-5xl flex-col gap-5">
        <PageHeader
          title="My Day"
          description={now}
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
        {seesCalendar && <TodayOnCalendar items={dates} today={today} />}
        {seesShifts || quiet ? (
          <div className={cn('grid gap-5', seesShifts && quiet && 'lg:grid-cols-[1.5fr_1fr]')}>
            {seesShifts && <Shifts shifts={shifts} today={today} />}
            {quiet && <QuietDeals deals={quiet} />}
          </div>
        ) : seesCalendar ? null : (
          <Card>
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              Nothing is planned for you here today. Use the menu to open your areas of work.
            </CardContent>
          </Card>
        )}
      </div>
    );
  }

  const [day, quiet, dates, feed] = await Promise.all([
    getMyDay(ctx),
    quietDeals,
    listTodayOnCalendar(ctx, today),
    getMyCalendarFeed(ctx),
  ]);
  const total = day.overdue.length + day.today.length;

  return (
    <div className="flex w-full max-w-5xl flex-col gap-5">
      <PageHeader
        title="My Day"
        description={
          total === 0
            ? `${now}, Nothing is due today.`
            : `${now}, ${total} ${total === 1 ? 'thing needs' : 'things need'} you today${day.overdue.length ? `, ${day.overdue.length} overdue` : ''}.`
        }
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

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex items-center gap-3 rounded-xl border bg-card p-4">
          <AlarmClock aria-hidden className="size-5 text-destructive-text" />
          <div>
            <p className="text-2xl font-semibold tabular-nums">{day.overdue.length}</p>
            <p className="text-xs text-muted-foreground">Overdue</p>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-xl border bg-card p-4">
          <CalendarCheck2 aria-hidden className="size-5 text-primary" />
          <div>
            <p className="text-2xl font-semibold tabular-nums">{day.today.length}</p>
            <p className="text-xs text-muted-foreground">Due today</p>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-xl border bg-card p-4">
          <CircleCheckBig aria-hidden className="size-5 text-positive-text" />
          <div>
            <p className="text-2xl font-semibold tabular-nums">{day.doneToday}</p>
            <p className="text-xs text-muted-foreground">Done today</p>
          </div>
        </div>
      </div>

      {hasPermission(ctx, 'tasks.manage') && (
        <TaskQuickAdd currentUserId={ctx.userId} placeholder="What else is on your list today?" />
      )}

      {dates.length > 0 && <TodayOnCalendar items={dates} today={today} />}

      <div className={cn('grid gap-5', quiet && 'lg:grid-cols-[1.5fr_1fr]')}>
        <div className="flex flex-col gap-5">
          {day.overdue.length > 0 && (
            <Section
              icon={AlarmClock}
              title="Overdue"
              count={day.overdue.length}
              tone="destructive"
            >
              <TaskList
                canManage={canManageTasks}
                tasks={day.overdue}
                timezone={ctx.tenant.timezone}
              />
            </Section>
          )}
          <Section icon={CalendarCheck2} title="Today" count={day.today.length} tone="primary">
            <TaskList
              canManage={canManageTasks}
              tasks={day.today}
              timezone={ctx.tenant.timezone}
              emptyText="Nothing due today."
            />
          </Section>
          <Section icon={CalendarDays} title="Next 7 days" count={day.upcoming.length} tone="muted">
            <TaskList
              canManage={canManageTasks}
              tasks={day.upcoming}
              timezone={ctx.tenant.timezone}
              emptyText="Nothing scheduled this week."
            />
          </Section>
          {day.noDate.length > 0 && (
            <Section icon={Inbox} title="No due date" count={day.noDate.length} tone="muted">
              <TaskList
                canManage={canManageTasks}
                tasks={day.noDate}
                timezone={ctx.tenant.timezone}
              />
            </Section>
          )}
        </div>

        {quiet && (
          <div className="flex flex-col gap-5">
            <QuietDeals deals={quiet} />
          </div>
        )}
      </div>
    </div>
  );
}
