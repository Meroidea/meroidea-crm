import { CalendarDays, GraduationCap, Palmtree, Timer } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { instantToZoned, zonedToday } from '@/lib/dates';
import { formatCalendarDate, formatDateTime } from '@/lib/format';
import { CalendarSubscribe } from '@/modules/calendar/components/calendar-subscribe';
import { getMyCalendarFeed } from '@/modules/calendar/queries';
import { listMyUpcomingShifts } from '@/modules/roster/queries';
import { RequestLeaveButton } from '@/modules/timeoff/components/time-off-tools';
import { getMyLeaveTotals, listLeaveRequests, listLeaveTypes } from '@/modules/timeoff/queries';
import { LEAVE_STATUS_LABELS } from '@/modules/timeoff/schemas';
import { ClockCard } from '@/modules/timesheets/components/timesheet-tools';
import { getOpenEntry } from '@/modules/timesheets/queries';
import { getTrainingFor } from '@/modules/training/queries';
import { hasPermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'My shift' };

const days = (value: string) => {
  const trimmed = value.includes('.') ? value.replace(/\.?0+$/, '') : value;
  return `${trimmed} ${trimmed === '1' ? 'day' : 'days'}`;
};

function Section({
  icon: Icon,
  title,
  action,
  children,
}: {
  icon: typeof Timer;
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Icon aria-hidden className="size-4 text-primary" />
          {title}
        </CardTitle>
        {action}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

/**
 * Staff self-service on their own phone (ADR-116): clock in and out with the workplace's location
 * rule, the next published shifts, time off and assigned training. Every section is the person's
 * own, through the same module queries and permissions as the full pages.
 */
export default async function KioskPage() {
  const ctx = await requireTenantContext();
  const can = {
    clock: hasPermission(ctx, 'timesheets.clock'),
    roster: hasPermission(ctx, 'rosters.view'),
    leave: hasPermission(ctx, 'timeoff.request'),
    learn: hasPermission(ctx, 'training.learn'),
  };
  if (!can.clock && !can.roster && !can.leave && !can.learn) notFound();
  const timezone = ctx.tenant.timezone;
  const today = zonedToday(timezone);

  const [open, shifts, types, totals, requests, training, feed] = await Promise.all([
    can.clock ? getOpenEntry(ctx) : null,
    can.roster ? listMyUpcomingShifts(ctx, 7) : [],
    can.leave ? listLeaveTypes(ctx) : [],
    can.leave ? getMyLeaveTotals(ctx, Number(today.slice(0, 4))) : [],
    can.leave ? listLeaveRequests(ctx, { scope: 'mine', statuses: ['pending', 'approved'] }) : [],
    can.learn ? getTrainingFor(ctx, ctx.userId) : null,
    can.roster ? getMyCalendarFeed(ctx) : null,
  ]);
  const openLabel = open ? instantToZoned(timezone, open.clockIn) : null;
  const coming = requests.filter((request) => request.endsOn >= today).slice(0, 5);
  const courses = (training?.courses ?? []).filter((course) => course.percent < 100);

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">My shift</h1>
        <p className="text-sm text-muted-foreground">
          {new Intl.DateTimeFormat('en-AU', {
            timeZone: timezone,
            weekday: 'long',
            day: 'numeric',
            month: 'long',
          }).format(new Date())}
        </p>
      </header>

      {can.clock && (
        <ClockCard
          workplaceRadius={ctx.tenant.clockLocation?.radiusMetres ?? null}
          open={
            open && openLabel
              ? {
                  since: open.clockIn.getTime(),
                  label:
                    openLabel.date === today
                      ? openLabel.time
                      : `${openLabel.time} on ${formatCalendarDate(openLabel.date)}`,
                }
              : null
          }
        />
      )}

      {can.roster && (
        <Section
          icon={CalendarDays}
          title="Next shifts"
          action={
            <Link href="/roster" className="text-sm text-primary hover:underline">
              Roster
            </Link>
          }
        >
          {!ctx.isSupport && (
            <div className="mb-2">
              <CalendarSubscribe
                includes={
                  hasPermission(ctx, 'tasks.view') ? 'your shifts and tasks' : 'your shifts'
                }
                feed={
                  feed && {
                    created: formatDateTime(ctx, feed.createdAt),
                    lastRead: feed.lastFetchedAt ? formatDateTime(ctx, feed.lastFetchedAt) : null,
                  }
                }
              />
            </div>
          )}
          {shifts.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No shifts coming up yet. They appear here as soon as the roster is published.
            </p>
          ) : (
            <ul className="flex flex-col divide-y">
              {shifts.map((shift) => (
                <li key={shift.id} className="flex flex-col gap-0.5 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">
                      {shift.date === today ? 'Today' : formatCalendarDate(shift.date)}
                    </span>
                    <span className="tabular-nums">
                      {shift.startTime}–{shift.endTime}
                      {shift.overnight && ' (next day)'}
                    </span>
                  </div>
                  {(shift.breakMinutes > 0 || shift.note) && (
                    <span className="text-xs text-muted-foreground">
                      {shift.breakMinutes > 0 && `${shift.breakMinutes} min break`}
                      {shift.breakMinutes > 0 && shift.note && ', '}
                      {shift.note}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      {can.leave && (
        <Section
          icon={Palmtree}
          title="Time off"
          action={<RequestLeaveButton types={types} today={today} />}
        >
          {totals.length > 0 && (
            <dl className="grid grid-cols-2 gap-2">
              {totals.map((total) => (
                <div key={total.leaveTypeId} className="rounded-lg border px-3 py-2">
                  <dt className="truncate text-xs text-muted-foreground">{total.name}</dt>
                  <dd className="font-semibold tabular-nums">{days(total.days)}</dd>
                </div>
              ))}
            </dl>
          )}
          <p className="mt-1 text-xs text-muted-foreground">Approved this year.</p>
          {coming.length > 0 && (
            <ul className="mt-3 flex flex-col divide-y">
              {coming.map((request) => (
                <li key={request.id} className="flex items-center justify-between gap-2 py-2">
                  <span className="min-w-0 text-sm">
                    <span className="block truncate font-medium">{request.leaveTypeName}</span>
                    <span className="text-xs text-muted-foreground">
                      {request.startsOn === request.endsOn
                        ? formatCalendarDate(request.startsOn)
                        : `${formatCalendarDate(request.startsOn)} to ${formatCalendarDate(request.endsOn)}`}
                    </span>
                  </span>
                  <Badge variant={request.status === 'approved' ? 'default' : 'outline'}>
                    {LEAVE_STATUS_LABELS[request.status]}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      {can.learn && (
        <Section
          icon={GraduationCap}
          title="Training"
          action={
            <Link href="/training" className="text-sm text-primary hover:underline">
              All training
            </Link>
          }
        >
          {courses.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {training && training.courses.length > 0
                ? 'All your assigned training is done.'
                : 'No training assigned to you.'}
            </p>
          ) : (
            <ul className="flex flex-col divide-y">
              {courses.map((course) => {
                const next = course.modules.find((lesson) => lesson.status !== 'passed');
                return (
                  <li key={course.id} className="flex flex-col gap-1.5 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate font-medium">{course.title}</span>
                      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                        {course.passed} of {course.total}
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label={`${course.title} progress`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={course.percent}
                      className="h-1.5 overflow-hidden rounded-full bg-muted"
                    >
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${course.percent}%` }}
                      />
                    </div>
                    {next && (
                      <Link
                        href={`/training/modules/${next.id}`}
                        className="text-sm text-primary hover:underline"
                      >
                        Continue: {next.title}
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
      )}
    </div>
  );
}
