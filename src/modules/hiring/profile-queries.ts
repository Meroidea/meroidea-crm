import 'server-only';

import { and, asc, desc, eq, gte, isNotNull, isNull, sql } from 'drizzle-orm';

import {
  leaveRequests,
  leaveTypes,
  payslips,
  roles,
  rosters,
  rosterShifts,
  rosterTeamMembers,
  rosterTeams,
  tenantMemberships,
  timeEntries,
  users,
} from '@/db/schema';
import {
  addDaysToDate,
  daysBetweenDates,
  instantToZoned,
  mondayOf,
  zonedDateToInstant,
  zonedToday,
} from '@/lib/dates';
import { formatUnits } from '@/modules/payroll/leave';
import type { TeamColor } from '@/modules/roster/rules';
import type { LeaveStatus } from '@/modules/timeoff/schemas';
import { canSeeWholeRoster } from '@/modules/roster/queries';
import { workedMinutes } from '@/modules/timesheets/minutes';
import { hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import { buildWorkPeriods, type WorkPeriod } from './work-periods';

/*
 * What other modules hold about one member of staff, for their profile (ADR-133). Every read
 * keeps the permission of the module it comes from: managing staff does not open the timesheets,
 * leave or pay of a business that keeps those with someone else.
 */

/** How far back the profile looks. The modules' own pages go further. */
const WEEKS_BACK = 12;

export type StaffAccess = {
  userId: string;
  loginEmail: string;
  roleId: string;
  roleName: string;
  roleKey: string;
  status: 'invited' | 'active' | 'deactivated';
  lastSeenAt: Date | null;
};

/** The person's login and what it lets them do. */
export async function getStaffAccess(
  ctx: TenantContext,
  userId: string | null,
): Promise<StaffAccess | null> {
  requirePermission(ctx, 'employees.manage');
  if (!userId) return null;
  const [row] = await withRls(ctx, (tx) =>
    tx
      .select({
        userId: tenantMemberships.userId,
        loginEmail: users.email,
        roleId: roles.id,
        roleName: roles.name,
        roleKey: roles.key,
        status: tenantMemberships.status,
        lastSeenAt: tenantMemberships.lastSeenAt,
      })
      .from(tenantMemberships)
      .innerJoin(users, eq(users.id, tenantMemberships.userId))
      .innerJoin(
        roles,
        and(eq(roles.tenantId, tenantMemberships.tenantId), eq(roles.id, tenantMemberships.roleId)),
      )
      .where(
        and(eq(tenantMemberships.tenantId, ctx.tenantId), eq(tenantMemberships.userId, userId)),
      )
      .limit(1),
  );
  return row ?? null;
}

/** The roster positions they can be rostered into; null when the viewer has no roster access. */
export async function listStaffPositions(
  ctx: TenantContext,
  userId: string | null,
): Promise<{ id: string; name: string; color: TeamColor }[] | null> {
  requirePermission(ctx, 'employees.manage');
  if (!hasPermission(ctx, 'rosters.view')) return null;
  if (!userId) return [];
  return withRls(ctx, (tx) =>
    tx
      .select({ id: rosterTeams.id, name: rosterTeams.name, color: rosterTeams.color })
      .from(rosterTeamMembers)
      .innerJoin(
        rosterTeams,
        and(
          eq(rosterTeams.tenantId, rosterTeamMembers.tenantId),
          eq(rosterTeams.id, rosterTeamMembers.teamId),
        ),
      )
      .where(
        and(
          eq(rosterTeamMembers.tenantId, ctx.tenantId),
          eq(rosterTeamMembers.userId, userId),
          isNull(rosterTeams.deletedAt),
        ),
      )
      .orderBy(asc(rosterTeams.name)),
  ) as Promise<{ id: string; name: string; color: TeamColor }[]>;
}

export type PayPeriod = { days: number; from: string; to: string };

/** People are paid by roster period, so the latest one that has started says how long it is. */
export async function getPayPeriod(ctx: TenantContext): Promise<PayPeriod | null> {
  requirePermission(ctx, 'employees.manage');
  if (!hasPermission(ctx, 'rosters.view')) return null;
  const [row] = await withRls(ctx, (tx) =>
    tx
      .select({ from: rosters.startsOn, to: rosters.endsOn })
      .from(rosters)
      .where(
        and(
          eq(rosters.tenantId, ctx.tenantId),
          isNull(rosters.deletedAt),
          eq(rosters.status, 'published'),
          sql`${rosters.startsOn} <= ${zonedToday(ctx.tenant.timezone)}::date`,
        ),
      )
      .orderBy(desc(rosters.startsOn))
      .limit(1),
  );
  return row ? { ...row, days: daysBetweenDates(row.from, row.to) + 1 } : null;
}

export type StaffAttendance = {
  /** Null when the viewer may not see them, which is different from there being none. */
  periods: WorkPeriod[] | null;
  upcoming:
    | {
        id: string;
        date: string;
        start: string;
        end: string;
        minutes: number;
        position: { name: string; color: TeamColor } | null;
        draft: boolean;
      }[]
    | null;
  clockIns:
    | {
        id: string;
        date: string;
        start: string;
        end: string | null;
        breakMinutes: number;
        minutes: number;
        source: 'clock' | 'manual' | 'roster';
        status: 'pending' | 'approved' | 'rejected';
        note: string | null;
      }[]
    | null;
  seesPay: boolean;
};

/** The last twelve weeks of a person's time, and their shifts from today on. */
export async function getStaffAttendance(
  ctx: TenantContext,
  person: { employeeId: string; userId: string },
): Promise<StaffAttendance> {
  requirePermission(ctx, 'employees.manage');
  const seesTime = hasPermission(ctx, 'timesheets.manage');
  const seesRoster = hasPermission(ctx, 'rosters.view') && canSeeWholeRoster(ctx);
  const seesPay = hasPermission(ctx, 'payroll.manage');
  const timezone = ctx.tenant.timezone;
  const today = zonedToday(timezone);
  const from = addDaysToDate(mondayOf(today), -7 * WEEKS_BACK);
  const since = zonedDateToInstant(timezone, from);

  const { entries, shifts, periods, slips } = await withRls(ctx, async (tx) => ({
    entries: seesTime
      ? await tx
          .select({
            id: timeEntries.id,
            clockIn: timeEntries.clockIn,
            clockOut: timeEntries.clockOut,
            breakMinutes: timeEntries.breakMinutes,
            source: timeEntries.source,
            status: timeEntries.status,
            note: timeEntries.note,
          })
          .from(timeEntries)
          .where(
            and(
              eq(timeEntries.tenantId, ctx.tenantId),
              eq(timeEntries.userId, person.userId),
              isNull(timeEntries.deletedAt),
              gte(timeEntries.clockIn, since),
            ),
          )
          .orderBy(desc(timeEntries.clockIn))
      : [],
    shifts: seesRoster
      ? await tx
          .select({
            id: rosterShifts.id,
            startsAt: rosterShifts.startsAt,
            endsAt: rosterShifts.endsAt,
            breakMinutes: rosterShifts.breakMinutes,
            publishedAt: rosterShifts.publishedAt,
            positionName: rosterTeams.name,
            positionColor: rosterTeams.color,
          })
          .from(rosterShifts)
          .leftJoin(
            rosterTeams,
            and(
              eq(rosterTeams.tenantId, rosterShifts.tenantId),
              eq(rosterTeams.id, rosterShifts.teamId),
            ),
          )
          .where(
            and(
              eq(rosterShifts.tenantId, ctx.tenantId),
              eq(rosterShifts.userId, person.userId),
              isNull(rosterShifts.deletedAt),
              gte(rosterShifts.startsAt, since),
              // Only whoever builds the roster sees a shift before it is published.
              hasPermission(ctx, 'rosters.manage')
                ? undefined
                : isNotNull(rosterShifts.publishedAt),
            ),
          )
          .orderBy(asc(rosterShifts.startsAt))
      : [],
    periods: hasPermission(ctx, 'rosters.view')
      ? await tx
          .select({ id: rosters.id, startsOn: rosters.startsOn, endsOn: rosters.endsOn })
          .from(rosters)
          .where(
            and(
              eq(rosters.tenantId, ctx.tenantId),
              isNull(rosters.deletedAt),
              eq(rosters.status, 'published'),
              gte(rosters.endsOn, from),
              sql`${rosters.startsOn} <= ${today}::date`,
            ),
          )
      : [],
    slips: seesPay
      ? await tx
          .select({ rosterId: payslips.rosterId, gross: payslips.gross, status: payslips.status })
          .from(payslips)
          .where(
            and(
              eq(payslips.tenantId, ctx.tenantId),
              eq(payslips.employeeId, person.employeeId),
              gte(payslips.periodEnd, from),
            ),
          )
      : [],
  }));

  const clockIns = entries.map((entry) => {
    const start = instantToZoned(timezone, entry.clockIn);
    return {
      id: entry.id,
      date: start.date,
      start: start.time,
      end: entry.clockOut ? instantToZoned(timezone, entry.clockOut).time : null,
      breakMinutes: entry.breakMinutes,
      minutes: workedMinutes(entry),
      source: entry.source as 'clock' | 'manual' | 'roster',
      status: entry.status as 'pending' | 'approved' | 'rejected',
      note: entry.note,
    };
  });
  const shiftRows = shifts.map((shift) => {
    const start = instantToZoned(timezone, shift.startsAt);
    return {
      id: shift.id,
      date: start.date,
      start: start.time,
      end: instantToZoned(timezone, shift.endsAt).time,
      minutes:
        Math.round((shift.endsAt.getTime() - shift.startsAt.getTime()) / 60_000) -
        shift.breakMinutes,
      position: shift.positionName
        ? { name: shift.positionName, color: shift.positionColor as TeamColor }
        : null,
      draft: shift.publishedAt === null,
    };
  });

  return {
    periods: seesTime
      ? buildWorkPeriods({
          rosters: periods,
          entries: clockIns.map((entry) => ({ ...entry, running: entry.end === null })),
          // Worked weeks only: what is still to come is listed as upcoming shifts.
          shifts: shiftRows.filter((shift) => !shift.draft && shift.date <= today),
          payslips: slips,
          today,
        })
      : null,
    upcoming: seesRoster ? shiftRows.filter((shift) => shift.date >= today) : null,
    clockIns: seesTime ? clockIns : null,
    seesPay,
  };
}

export type StaffLeave = {
  requests:
    | {
        id: string;
        typeName: string;
        startsOn: string;
        endsOn: string;
        days: string;
        note: string | null;
        status: LeaveStatus;
        decisionNote: string | null;
      }[]
    | null;
  /** Hours; null when the viewer may not see pay, `recorded: false` when nothing has accrued. */
  balances: { recorded: boolean; annual: string; personal: string; long_service: string } | null;
};

export async function getStaffLeave(
  ctx: TenantContext,
  person: { employeeId: string; userId: string | null },
): Promise<StaffLeave> {
  requirePermission(ctx, 'employees.manage');
  const { userId } = person;
  return withRls(ctx, async (tx) => {
    const requests = !hasPermission(ctx, 'timeoff.manage')
      ? null
      : !userId
        ? []
        : await tx
            .select({
              id: leaveRequests.id,
              typeName: leaveTypes.name,
              startsOn: leaveRequests.startsOn,
              endsOn: leaveRequests.endsOn,
              days: leaveRequests.days,
              note: leaveRequests.note,
              status: leaveRequests.status,
              decisionNote: leaveRequests.decisionNote,
            })
            .from(leaveRequests)
            .innerJoin(
              leaveTypes,
              and(
                eq(leaveTypes.tenantId, leaveRequests.tenantId),
                eq(leaveTypes.id, leaveRequests.leaveTypeId),
              ),
            )
            .where(and(eq(leaveRequests.tenantId, ctx.tenantId), eq(leaveRequests.userId, userId)))
            .orderBy(desc(leaveRequests.startsOn), desc(leaveRequests.createdAt))
            .limit(100);
    let balances: StaffLeave['balances'] = null;
    if (hasPermission(ctx, 'payroll.manage')) {
      const [row] = (await tx.execute(sql`
        select coalesce(sum(units) filter (where leave_kind = 'annual'), 0)::int as annual,
               coalesce(sum(units) filter (where leave_kind = 'personal'), 0)::int as personal,
               coalesce(sum(units) filter (where leave_kind = 'long_service'), 0)::int as long,
               count(*)::int as n
        from leave_transactions
        where tenant_id = ${ctx.tenantId} and employee_id = ${person.employeeId}`)) as unknown as {
        annual: number;
        personal: number;
        long: number;
        n: number;
      }[];
      balances = {
        recorded: Boolean(row?.n),
        annual: formatUnits(row?.annual ?? 0),
        personal: formatUnits(row?.personal ?? 0),
        long_service: formatUnits(row?.long ?? 0),
      };
    }
    return { requests: requests as StaffLeave['requests'], balances };
  });
}

/** Their payslips, newest first; null when the viewer does not run payroll. */
export async function listStaffPayslips(ctx: TenantContext, employeeId: string) {
  requirePermission(ctx, 'employees.manage');
  if (!hasPermission(ctx, 'payroll.manage')) return null;
  return withRls(ctx, (tx) =>
    tx
      .select({
        id: payslips.id,
        status: payslips.status,
        periodStart: payslips.periodStart,
        periodEnd: payslips.periodEnd,
        paymentDate: payslips.paymentDate,
        gross: payslips.gross,
        net: payslips.net,
        superAmount: payslips.superAmount,
        currency: payslips.currency,
      })
      .from(payslips)
      .where(and(eq(payslips.tenantId, ctx.tenantId), eq(payslips.employeeId, employeeId)))
      .orderBy(desc(payslips.periodStart))
      .limit(26),
  );
}
