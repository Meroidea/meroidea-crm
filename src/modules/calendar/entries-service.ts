import 'server-only';

import { and, eq, isNull } from 'drizzle-orm';

import { calendarEntries } from '@/db/schema';
import { zonedDateTimeToInstant } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { formatCalendarDate } from '@/lib/format';
import { listRoleOptions } from '@/modules/access/queries';
import { getMyName, listMemberIdsWithPermission } from '@/modules/members/queries';
import { deliverEmails, notify, type NoticeInput } from '@/modules/notifications/service';
import { audit } from '@/server/audit';
import { hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';

import { isBroadAudience, isMoment, type Audience, type CalendarEntryInput } from './schemas';

/** When a reminder with no time is due, as in app.calendar_reminder_sweep. */
const REMIND_AT = '08:00';

/** A platform owner on support is visiting: the calendar is the business's own. */
function refuseSupport(ctx: TenantContext) {
  if (ctx.isSupport) {
    throw new AppError('FORBIDDEN', 'Dates are changed by people in the business, not by support.');
  }
}

/** The entry when this person may change it. One they cannot see looks the same as none. */
async function findForChange(tx: Tx, ctx: TenantContext, id: string) {
  const [entry] = await tx
    .select()
    .from(calendarEntries)
    .where(
      and(
        eq(calendarEntries.tenantId, ctx.tenantId),
        eq(calendarEntries.id, id),
        isNull(calendarEntries.deletedAt),
      ),
    )
    .limit(1);
  if (!entry) throw new AppError('NOT_FOUND', 'That date was not found.');
  const isMine = entry.ownerUserId === ctx.userId;
  const mayManage =
    isBroadAudience(entry.audience as Audience) && hasPermission(ctx, 'calendar.manage');
  if (!isMine && !mayManage) {
    throw new AppError('FORBIDDEN', 'Only the person who added this date can change it.');
  }
  return { entry, isMine };
}

/** Who it is shared with, checked against the business. */
async function resolveAudience(ctx: TenantContext, input: CalendarEntryInput) {
  if (isBroadAudience(input.audience) && !hasPermission(ctx, 'calendar.manage')) {
    throw new AppError('FORBIDDEN', 'Your role can share dates with chosen people only.', {
      audience: ['Choose people, or keep it to yourself'],
    });
  }
  if (input.audience === 'people') {
    // Someone who left, or whose role lost the calendar, is dropped rather than blocking an edit.
    const allowed = new Set(await listMemberIdsWithPermission(ctx, 'calendar.view'));
    const userIds = [...new Set(input.userIds)].filter((id) => allowed.has(id));
    if (userIds.length === 0) {
      throw new AppError('VALIDATION', 'Choose who to share it with.', {
        userIds: ['Choose at least one person who can open the calendar'],
      });
    }
    return { audience: input.audience, audienceUserIds: userIds, audienceRoleIds: [] };
  }
  if (input.audience === 'roles') {
    const known = new Set((await listRoleOptions(ctx)).map((role) => role.id));
    const roleIds = [...new Set(input.roleIds)].filter((id) => known.has(id));
    if (roleIds.length === 0) {
      throw new AppError('VALIDATION', 'Choose who to share it with.', {
        roleIds: ['Choose at least one role'],
      });
    }
    return { audience: input.audience, audienceUserIds: [], audienceRoleIds: roleIds };
  }
  return { audience: input.audience, audienceUserIds: [], audienceRoleIds: [] };
}

const whenText = (value: { startsOn: string; allDay: boolean }, startTime: string | null) =>
  value.allDay || !startTime
    ? formatCalendarDate(value.startsOn)
    : `${formatCalendarDate(value.startsOn)} at ${startTime}`;

/**
 * Adds a date, or changes one. People named on it are told when they are added and when it moves.
 * The audit log says what kind of date it is and how widely it is shared, never its title or note:
 * a private date stays private from whoever reads the log.
 */
export async function saveCalendarEntry(
  ctx: TenantContext,
  input: CalendarEntryInput,
): Promise<{ id: string }> {
  requirePermission(ctx, 'calendar.create');
  refuseSupport(ctx);
  const shared = await resolveAudience(ctx, input);
  const name = shared.audience === 'people' ? await getMyName(ctx) : '';
  const zone = ctx.tenant.timezone;
  const values = {
    title: input.title,
    kind: input.kind,
    allDay: input.allDay,
    startsOn: input.startsOn,
    endsOn: input.endsOn,
    startsAt:
      !input.allDay && input.startTime
        ? zonedDateTimeToInstant(zone, input.startsOn, input.startTime)
        : null,
    endsAt:
      !input.allDay && input.endTime
        ? zonedDateTimeToInstant(zone, input.endsOn, input.endTime)
        : null,
    repeats: input.repeats,
    repeatsUntil: input.repeats === 'none' ? null : input.repeatsUntil,
    location: input.location,
    note: input.note,
    ...shared,
  };
  if (
    !isMoment(input.kind) &&
    values.startsAt &&
    values.endsAt &&
    values.endsAt <= values.startsAt
  ) {
    throw new AppError('VALIDATION', 'The finish has to be after the start.', {
      endTime: ['The finish has to be after the start'],
    });
  }

  // One that has already gone by would be saved and then never remind anyone.
  const remindAt =
    input.kind === 'reminder' && input.repeats === 'none'
      ? (values.startsAt ?? zonedDateTimeToInstant(zone, input.startsOn, REMIND_AT))
      : null;
  const refusePastReminder = () => {
    if (!remindAt || remindAt.getTime() > Date.now()) return;
    throw new AppError('VALIDATION', 'That reminder would already have passed.', {
      startTime: [
        input.startTime
          ? 'This time has passed, choose a later one'
          : 'Without a time it is due at 8:00 am, which has passed. Choose a time',
      ],
    });
  };

  const result = await withRls(ctx, async (tx) => {
    const notice = (userId: string, type: 'calendar_shared' | 'calendar_changed'): NoticeInput => ({
      userId,
      type,
      title:
        type === 'calendar_shared'
          ? `${name} added you to ${input.title}`
          : `${input.title} has moved`,
      body: whenText(input, input.startTime),
      url: `/calendar?day=${input.startsOn}`,
      email: true,
    });

    if (!input.id) {
      refusePastReminder();
      const [created] = await tx
        .insert(calendarEntries)
        .values({ ...values, tenantId: ctx.tenantId, ownerUserId: ctx.userId })
        .returning({ id: calendarEntries.id });
      if (!created) throw new AppError('INTERNAL', 'The date could not be saved.');
      await audit(tx, ctx, {
        action: 'create',
        entityType: 'calendar_entry',
        entityId: created.id,
        context: { kind: input.kind, audience: shared.audience },
      });
      const emails = await notify(
        tx,
        ctx,
        shared.audienceUserIds.map((id) => notice(id, 'calendar_shared')),
      );
      return { id: created.id, emails };
    }

    const { entry, isMine } = await findForChange(tx, ctx, input.id);
    if (!isMine && !isBroadAudience(shared.audience)) {
      throw new AppError('FORBIDDEN', 'Someone else added this date, so it stays shared.', {
        audience: ['Choose roles or everyone'],
      });
    }
    await tx
      .update(calendarEntries)
      .set({ ...values, updatedBy: ctx.userId })
      .where(and(eq(calendarEntries.tenantId, ctx.tenantId), eq(calendarEntries.id, entry.id)));
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'calendar_entry',
      entityId: entry.id,
      changes:
        entry.audience === shared.audience ? null : { audience: [entry.audience, shared.audience] },
      context: { kind: input.kind, audience: shared.audience },
    });
    const moved =
      entry.startsOn !== values.startsOn ||
      entry.endsOn !== values.endsOn ||
      entry.startsAt?.getTime() !== values.startsAt?.getTime() ||
      entry.endsAt?.getTime() !== values.endsAt?.getTime();
    if (moved || entry.kind !== input.kind) refusePastReminder();
    const already = new Set(entry.audienceUserIds);
    const emails = await notify(
      tx,
      ctx,
      shared.audienceUserIds.flatMap((id) =>
        !already.has(id)
          ? [notice(id, 'calendar_shared')]
          : moved
            ? [notice(id, 'calendar_changed')]
            : [],
      ),
    );
    return { id: entry.id, emails };
  });
  await deliverEmails(ctx, result.emails);
  return { id: result.id };
}

/** Takes a date off the calendar, for everyone it was shared with. People named on it are told. */
export async function deleteCalendarEntry(ctx: TenantContext, id: string): Promise<{ id: string }> {
  requirePermission(ctx, 'calendar.create');
  refuseSupport(ctx);
  const emails = await withRls(ctx, async (tx) => {
    const { entry } = await findForChange(tx, ctx, id);
    await tx
      .update(calendarEntries)
      .set({ deletedAt: new Date(), updatedBy: ctx.userId })
      .where(and(eq(calendarEntries.tenantId, ctx.tenantId), eq(calendarEntries.id, entry.id)));
    await audit(tx, ctx, {
      action: 'delete',
      entityType: 'calendar_entry',
      entityId: entry.id,
      context: { kind: entry.kind, audience: entry.audience },
    });
    return notify(
      tx,
      ctx,
      entry.audienceUserIds.map((userId) => ({
        userId,
        type: 'calendar_changed',
        title: `${entry.title} was taken off the calendar`,
        body: formatCalendarDate(entry.startsOn),
        url: `/calendar?day=${entry.startsOn}`,
        email: true,
      })),
    );
  });
  await deliverEmails(ctx, emails);
  return { id };
}
