import 'server-only';

import { and, asc, eq, gte, isNull, lte, ne, or, sql } from 'drizzle-orm';

import { calendarEntries, publicHolidays, roles, users } from '@/db/schema';
import { addDaysToDate, instantToZoned } from '@/lib/dates';
import { hasFeature, hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';
import { listRoleOptions } from '@/modules/access/queries';
import { listActiveMembers, listMemberIdsWithPermission } from '@/modules/members/queries';
import { listProjectsDueBetween } from '@/modules/projects/queries';
import { listMyShiftsBetween } from '@/modules/roster/queries';
import { listMyTasksDueBetween } from '@/modules/tasks/queries';
import { listApprovedLeaveBetween } from '@/modules/timeoff/queries';

import { birthdaysBetween, occurrencesBetween } from './repeat';
import { isBroadAudience, type Audience, type EntryKind, type Repeats } from './schemas';
import { groupOfKind, type CalendarEntry, type CalendarItem } from './types';

const names = new Intl.ListFormat('en-AU', { type: 'conjunction' });

/**
 * The dates people added that this person may see (the table's policy decides which) and that touch
 * the given days, plus every repeating one that started by then.
 */
export async function listEntriesBetween(
  ctx: TenantContext,
  from: string,
  to: string,
): Promise<CalendarEntry[]> {
  requirePermission(ctx, 'calendar.view');
  const { rows, people, roleNames } = await withRls(ctx, async (tx) => {
    const rows = await tx
      .select({ entry: calendarEntries, ownerName: users.fullName })
      .from(calendarEntries)
      .leftJoin(users, eq(users.id, calendarEntries.ownerUserId))
      .where(
        and(
          eq(calendarEntries.tenantId, ctx.tenantId),
          isNull(calendarEntries.deletedAt),
          lte(calendarEntries.startsOn, to),
          or(
            gte(calendarEntries.endsOn, from),
            and(
              ne(calendarEntries.repeats, 'none'),
              or(
                isNull(calendarEntries.repeatsUntil),
                // The last repeat can run on past the day repeating stops.
                sql`${calendarEntries.repeatsUntil} + (${calendarEntries.endsOn} - ${calendarEntries.startsOn}) >= ${from}::date`,
              ),
            ),
          ),
        ),
      )
      .orderBy(asc(calendarEntries.startsOn), asc(calendarEntries.startsAt))
      .limit(2000);
    const people = rows.some((row) => row.entry.audience === 'people')
      ? await tx.select({ id: users.id, name: users.fullName }).from(users)
      : [];
    const roleNames = rows.some((row) => row.entry.audience === 'roles')
      ? await tx
          .select({ id: roles.id, name: roles.name })
          .from(roles)
          .where(eq(roles.tenantId, ctx.tenantId))
      : [];
    return { rows, people, roleNames };
  });
  const personName = new Map(people.map((row) => [row.id, row.name]));
  const roleName = new Map(roleNames.map((row) => [row.id, row.name]));
  const known = (ids: string[], map: Map<string, string>) =>
    ids.flatMap((id) => map.get(id) ?? []).sort((a, b) => a.localeCompare(b));

  return rows.map(({ entry, ownerName }) => {
    const audience = entry.audience as Audience;
    const isMine = entry.ownerUserId === ctx.userId;
    const time = (instant: Date | null) =>
      instant ? instantToZoned(ctx.tenant.timezone, instant).time : null;
    const mayManage = isBroadAudience(audience) && hasPermission(ctx, 'calendar.manage');
    const mayChange =
      !ctx.isSupport && (mayManage || (isMine && hasPermission(ctx, 'calendar.create')));
    return {
      id: entry.id,
      title: entry.title,
      kind: entry.kind as EntryKind,
      allDay: entry.allDay,
      startsOn: entry.startsOn,
      endsOn: entry.endsOn,
      startTime: time(entry.startsAt),
      endTime: time(entry.endsAt),
      repeats: entry.repeats as Repeats,
      repeatsUntil: entry.repeatsUntil,
      location: entry.location,
      note: entry.note,
      audience,
      userIds: entry.audienceUserIds,
      roleIds: entry.audienceRoleIds,
      ownerName: ownerName ?? 'Someone who has left',
      isMine,
      sharedWith:
        audience === 'me'
          ? 'Only you'
          : audience === 'everyone'
            ? 'Everyone'
            : audience === 'people'
              ? names.format(known(entry.audienceUserIds, personName)) || 'People who have left'
              : names.format(known(entry.audienceRoleIds, roleName)) || 'A role that was removed',
      canEdit: mayChange,
      canDelete: mayChange,
    };
  });
}

/** Entries as items on the days they fall on. */
export function entryItems(entries: CalendarEntry[], from: string, to: string): CalendarItem[] {
  return entries.flatMap((entry) =>
    occurrencesBetween(entry, from, to).map((day) => ({
      key: `entry-${entry.id}-${day.startsOn}`,
      group: groupOfKind(entry.kind),
      title: entry.title,
      ...day,
      time:
        entry.startTime && entry.endTime ? { start: entry.startTime, end: entry.endTime } : null,
      entryId: entry.id,
    })),
  );
}

/**
 * Staff birthdays between two days. The database gives the day and month only, and only to someone
 * with `calendar.birthdays`; without it this is empty.
 */
async function birthdayItems(
  ctx: TenantContext,
  from: string,
  to: string,
): Promise<CalendarItem[]> {
  if (!hasPermission(ctx, 'calendar.birthdays') || !hasFeature(ctx, 'staff')) return [];
  const rows = (await withRls(ctx, (tx) =>
    tx.execute(sql`
      select employee_id as id, full_name as name, birth_month as month, birth_day as day
      from app.staff_birthdays() order by full_name`),
  )) as unknown as { id: string; name: string; month: number; day: number }[];
  return rows.flatMap((row) =>
    birthdaysBetween(row.month, row.day, from, to).map((date) => ({
      key: `birthday-${row.id}-${date}`,
      group: 'birthday' as const,
      title: `${row.name}’s birthday`,
      startsOn: date,
      endsOn: date,
      time: null,
      ...(hasPermission(ctx, 'employees.manage') ? { href: `/staff/${row.id}` } : {}),
    })),
  );
}

async function holidayItems(ctx: TenantContext, from: string, to: string): Promise<CalendarItem[]> {
  if (!hasPermission(ctx, 'rosters.view')) return [];
  const rows = await withRls(ctx, (tx) =>
    tx
      .select({ id: publicHolidays.id, day: publicHolidays.day, name: publicHolidays.name })
      .from(publicHolidays)
      .where(
        and(
          eq(publicHolidays.tenantId, ctx.tenantId),
          gte(publicHolidays.day, from),
          lte(publicHolidays.day, to),
        ),
      ),
  );
  return rows.map((row) => ({
    key: `holiday-${row.id}`,
    group: 'holiday',
    title: row.name,
    startsOn: row.day,
    endsOn: row.day,
    time: null,
  }));
}

/** Work that My Day or its own page lists already: the person's shifts and tasks, and projects due. */
async function ownWorkItems(ctx: TenantContext, from: string, to: string): Promise<CalendarItem[]> {
  const zone = ctx.tenant.timezone;
  const [shifts, tasks, projects] = await Promise.all([
    hasPermission(ctx, 'rosters.view') ? listMyShiftsBetween(ctx, from, to) : [],
    hasPermission(ctx, 'tasks.view') ? listMyTasksDueBetween(ctx, from, to) : [],
    hasPermission(ctx, 'projects.view') ? listProjectsDueBetween(ctx, from, to) : [],
  ]);
  return [
    ...shifts.map((shift): CalendarItem => {
      const start = instantToZoned(zone, shift.startsAt);
      const end = instantToZoned(zone, shift.endsAt);
      return {
        key: `shift-${shift.id}`,
        group: 'shift',
        title: 'Shift',
        startsOn: start.date,
        // An overnight shift is shown on the day it starts, as on the roster.
        endsOn: start.date,
        time: { start: start.time, end: end.time },
        href: '/roster',
      };
    }),
    ...tasks.map((task): CalendarItem => {
      const day = instantToZoned(zone, task.dueAt).date;
      return {
        key: `task-${task.id}`,
        group: 'task',
        title: task.title,
        startsOn: day,
        endsOn: day,
        time: null,
        href: '/my-day',
      };
    }),
    ...projects.map((project): CalendarItem => ({
      key: `project-${project.id}`,
      group: 'project',
      title: `${project.name} is due`,
      startsOn: project.dueOn,
      endsOn: project.dueOn,
      time: null,
      href: `/projects/${project.id}`,
    })),
  ];
}

async function leaveItems(ctx: TenantContext, from: string, to: string): Promise<CalendarItem[]> {
  if (!hasPermission(ctx, 'timeoff.request') && !hasPermission(ctx, 'timeoff.manage')) return [];
  return (await listApprovedLeaveBetween(ctx, from, to)).map((leave) => ({
    key: `leave-${leave.id}`,
    group: 'leave',
    title: leave.userId === ctx.userId ? leave.typeName : `${leave.personName}, ${leave.typeName}`,
    startsOn: leave.startsOn,
    endsOn: leave.endsOn,
    time: null,
    href: '/time-off',
  }));
}

/** All-day things first, then by start time, then by name. */
export function sortItems(items: CalendarItem[]): CalendarItem[] {
  return [...items].sort(
    (a, b) =>
      a.startsOn.localeCompare(b.startsOn) ||
      (a.time?.start ?? '').localeCompare(b.time?.start ?? '') ||
      a.title.localeCompare(b.title),
  );
}

/**
 * Everything on the person's calendar between two days: dates people added, and dates from other
 * areas, each only when their role already lets them see that area (ADR-141).
 */
export async function loadCalendar(
  ctx: TenantContext,
  from: string,
  to: string,
): Promise<{ items: CalendarItem[]; entries: CalendarEntry[] }> {
  requirePermission(ctx, 'calendar.view');
  const [entries, ...others] = await Promise.all([
    listEntriesBetween(ctx, from, to),
    birthdayItems(ctx, from, to),
    holidayItems(ctx, from, to),
    leaveItems(ctx, from, to),
    ownWorkItems(ctx, from, to),
  ]);
  const items = sortItems([...entryItems(entries, from, to), ...others.flat()]);
  const shown = new Set(items.map((item) => item.entryId));
  return { items, entries: entries.filter((entry) => shown.has(entry.id)) };
}

/** Today's dates for My Day, without the shifts and tasks it already lists. */
export async function listTodayOnCalendar(
  ctx: TenantContext,
  today: string,
): Promise<CalendarItem[]> {
  if (!hasPermission(ctx, 'calendar.view')) return [];
  const [entries, ...others] = await Promise.all([
    listEntriesBetween(ctx, today, today),
    birthdayItems(ctx, today, today),
    holidayItems(ctx, today, today),
    leaveItems(ctx, today, today),
  ]);
  return sortItems([...entryItems(entries, today, today), ...others.flat()]);
}

/** Entries for the person's calendar feed: 60 days back to a year ahead, as My Day's tasks are. */
export async function listEntriesForFeed(ctx: TenantContext, today: string) {
  const from = addDaysToDate(today, -60);
  const to = addDaysToDate(today, 366);
  const entries = await listEntriesBetween(ctx, from, to);
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  return entryItems(entries, from, to).flatMap((item) => {
    const entry = byId.get(item.entryId ?? '');
    return entry ? [{ item, entry }] : [];
  });
}

export type ShareOptions = {
  people: { id: string; name: string }[];
  /** Empty unless the person may share with roles. */
  roles: { id: string; name: string }[];
};

/** Who a date can be shared with: colleagues who can open the calendar, and roles for a manager. */
export async function listShareOptions(ctx: TenantContext): Promise<ShareOptions> {
  if (!hasPermission(ctx, 'calendar.create')) return { people: [], roles: [] };
  const [members, allowed, roleOptions] = await Promise.all([
    listActiveMembers(ctx),
    listMemberIdsWithPermission(ctx, 'calendar.view'),
    hasPermission(ctx, 'calendar.manage') ? listRoleOptions(ctx) : [],
  ]);
  const canOpen = new Set(allowed);
  return {
    people: members
      .filter((member) => member.userId !== ctx.userId && canOpen.has(member.userId))
      .map((member) => ({ id: member.userId, name: member.fullName })),
    roles: roleOptions.map(({ id, name }) => ({ id, name })),
  };
}
