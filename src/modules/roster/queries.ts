import 'server-only';

import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte } from 'drizzle-orm';

import {
  employees,
  employmentContracts,
  leaveRequests,
  leaveTypes,
  publicHolidays,
  rosterShifts,
  rosterTeamMembers,
  rosterTeams,
  rosters,
  workforceSettings,
} from '@/db/schema';
import { addDaysToDate, instantToZoned, zonedDateToInstant, zonedToday } from '@/lib/dates';
import { awardInterpreter } from '@/modules/awards';
import { withRatesOn } from '@/modules/hiring/award-in-force';
import { dayLoadings } from '@/modules/hiring/award-rates';
import { readAwardRates } from '@/modules/hiring/award-sync';
import { agreementOn } from '@/modules/hiring/pay-changes';
import { hasFeature, hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import { DEFAULT_BREAK_RULES, ORDINARY_LOADINGS, type TeamColor } from './rules';
import type {
  RemovedShift,
  RosterLeave,
  RosterRates,
  RosterRules,
  RosterShift,
  RosterSummary,
  RosterTeam,
} from './types';

const summary = {
  id: rosters.id,
  startsOn: rosters.startsOn,
  endsOn: rosters.endsOn,
  status: rosters.status,
  publishedAt: rosters.publishedAt,
  authorisedAt: rosters.authorisedAt,
};

/**
 * The roster whose period contains `date`, if there is one the person may see. Someone who
 * cannot manage rosters only ever gets a published one; the database enforces the same rule.
 */
export async function getRosterForDate(
  ctx: TenantContext,
  date: string,
): Promise<RosterSummary | null> {
  requirePermission(ctx, 'rosters.view');
  const [row] = await withRls(ctx, (tx) =>
    tx
      .select(summary)
      .from(rosters)
      .where(
        and(
          eq(rosters.tenantId, ctx.tenantId),
          isNull(rosters.deletedAt),
          lte(rosters.startsOn, date),
          gte(rosters.endsOn, date),
          hasPermission(ctx, 'rosters.manage') ? undefined : eq(rosters.status, 'published'),
        ),
      )
      .limit(1),
  );
  return row ?? null;
}

/** One roster by id, for someone who manages rosters. */
export async function getRoster(ctx: TenantContext, id: string): Promise<RosterSummary | null> {
  requirePermission(ctx, 'rosters.manage');
  const [row] = await withRls(ctx, (tx) =>
    tx
      .select(summary)
      .from(rosters)
      .where(and(eq(rosters.tenantId, ctx.tenantId), eq(rosters.id, id), isNull(rosters.deletedAt)))
      .limit(1),
  );
  return row ?? null;
}

/** Which roster each of these live shifts is on, for someone who manages rosters. */
export async function rostersOfShifts(
  ctx: TenantContext,
  shiftIds: string[],
): Promise<Map<string, string>> {
  requirePermission(ctx, 'rosters.manage');
  if (shiftIds.length === 0) return new Map();
  const rows = await withRls(ctx, (tx) =>
    tx
      .select({ id: rosterShifts.id, rosterId: rosterShifts.rosterId })
      .from(rosterShifts)
      .where(
        and(
          eq(rosterShifts.tenantId, ctx.tenantId),
          inArray(rosterShifts.id, shiftIds),
          isNull(rosterShifts.deletedAt),
        ),
      ),
  );
  return new Map(rows.map((row) => [row.id, row.rosterId]));
}

/**
 * Rosters covering any of the days from `from` to `to`, both inclusive, that the person may see:
 * one query where looking day by day would take one per day.
 */
export async function listRostersBetween(
  ctx: TenantContext,
  from: string,
  to: string,
): Promise<RosterSummary[]> {
  requirePermission(ctx, 'rosters.view');
  return withRls(ctx, (tx) =>
    tx
      .select(summary)
      .from(rosters)
      .where(
        and(
          eq(rosters.tenantId, ctx.tenantId),
          isNull(rosters.deletedAt),
          lte(rosters.startsOn, to),
          gte(rosters.endsOn, from),
          hasPermission(ctx, 'rosters.manage') ? undefined : eq(rosters.status, 'published'),
        ),
      )
      .orderBy(asc(rosters.startsOn)),
  );
}

/** Whether an earlier roster exists to copy shifts from when creating one starting `startsOn`. */
export async function hasEarlierRoster(ctx: TenantContext, startsOn: string): Promise<boolean> {
  requirePermission(ctx, 'rosters.manage');
  const [row] = await withRls(ctx, (tx) =>
    tx
      .select({ id: rosters.id })
      .from(rosters)
      .where(
        and(
          eq(rosters.tenantId, ctx.tenantId),
          isNull(rosters.deletedAt),
          lt(rosters.endsOn, startsOn),
        ),
      )
      .orderBy(desc(rosters.startsOn))
      .limit(1),
  );
  return Boolean(row);
}

/** Owners, managers and whoever builds the roster see everyone on it; other staff see themselves. */
export function canSeeWholeRoster(ctx: TenantContext): boolean {
  return hasPermission(ctx, 'rosters.view_all') || hasPermission(ctx, 'rosters.manage');
}

export async function listRosterShifts(
  ctx: TenantContext,
  rosterId: string,
): Promise<RosterShift[]> {
  requirePermission(ctx, 'rosters.view');
  const manages = hasPermission(ctx, 'rosters.manage');
  const rows = await withRls(ctx, (tx) =>
    tx
      .select({
        id: rosterShifts.id,
        userId: rosterShifts.userId,
        teamId: rosterShifts.teamId,
        startsAt: rosterShifts.startsAt,
        endsAt: rosterShifts.endsAt,
        breakMinutes: rosterShifts.breakMinutes,
        breaks: rosterShifts.breaks,
        autoBreaks: rosterShifts.autoBreaks,
        note: rosterShifts.note,
        publishedAt: rosterShifts.publishedAt,
        unpublishedChanges: rosterShifts.unpublishedChanges,
      })
      .from(rosterShifts)
      .where(
        and(
          eq(rosterShifts.tenantId, ctx.tenantId),
          eq(rosterShifts.rosterId, rosterId),
          isNull(rosterShifts.deletedAt),
          // Only whoever builds the roster sees a shift before it is published.
          manages ? undefined : isNotNull(rosterShifts.publishedAt),
          // General staff see their own shifts only; RLS enforces the same.
          canSeeWholeRoster(ctx) ? undefined : eq(rosterShifts.userId, ctx.userId),
        ),
      )
      .orderBy(asc(rosterShifts.startsAt)),
  );

  const timezone = ctx.tenant.timezone;
  return rows.map((row) => {
    const start = instantToZoned(timezone, row.startsAt);
    const end = instantToZoned(timezone, row.endsAt);
    const minutes = Math.round((row.endsAt.getTime() - row.startsAt.getTime()) / 60_000);
    return {
      id: row.id,
      userId: row.userId,
      teamId: row.teamId,
      date: start.date,
      startTime: start.time,
      endTime: end.time,
      overnight: end.date !== start.date,
      breaks: row.breaks,
      autoBreaks: row.autoBreaks,
      breakMinutes: row.breakMinutes,
      paidMinutes: minutes - row.breakMinutes,
      note: row.note,
      published: row.publishedAt !== null,
      unpublishedChanges: row.unpublishedChanges,
    };
  });
}

/** Published shifts removed since the last publish: the people on them have not been told. */
export async function listRemovedShifts(
  ctx: TenantContext,
  rosterId: string,
): Promise<RemovedShift[]> {
  requirePermission(ctx, 'rosters.manage');
  const rows = await withRls(ctx, (tx) =>
    tx
      .select({
        id: rosterShifts.id,
        userId: rosterShifts.userId,
        startsAt: rosterShifts.startsAt,
        endsAt: rosterShifts.endsAt,
      })
      .from(rosterShifts)
      .where(
        and(
          eq(rosterShifts.tenantId, ctx.tenantId),
          eq(rosterShifts.rosterId, rosterId),
          isNotNull(rosterShifts.deletedAt),
          rosterShifts.unpublishedChanges,
        ),
      )
      .orderBy(asc(rosterShifts.startsAt)),
  );
  const timezone = ctx.tenant.timezone;
  return rows.map((row) => {
    const start = instantToZoned(timezone, row.startsAt);
    return {
      id: row.id,
      userId: row.userId,
      date: start.date,
      startTime: start.time,
      endTime: instantToZoned(timezone, row.endsAt).time,
    };
  });
}

/** The workspace's teams. Membership comes back only as far as the person may see it. */
export async function listRosterTeams(ctx: TenantContext): Promise<RosterTeam[]> {
  requirePermission(ctx, 'rosters.view');
  return withRls(ctx, async (tx) => {
    const teams = await tx
      .select({ id: rosterTeams.id, name: rosterTeams.name, color: rosterTeams.color })
      .from(rosterTeams)
      .where(and(eq(rosterTeams.tenantId, ctx.tenantId), isNull(rosterTeams.deletedAt)))
      .orderBy(asc(rosterTeams.name));
    const members = teams.length
      ? await tx
          .select({ teamId: rosterTeamMembers.teamId, userId: rosterTeamMembers.userId })
          .from(rosterTeamMembers)
          .where(eq(rosterTeamMembers.tenantId, ctx.tenantId))
      : [];
    return teams.map((team) => ({
      id: team.id,
      name: team.name,
      color: team.color as TeamColor,
      memberIds: members.filter((row) => row.teamId === team.id).map((row) => row.userId),
    }));
  });
}

/** Loadings, break rules and public holidays; ordinary rates until the workspace saves its own. */
export async function getRosterRules(ctx: TenantContext): Promise<RosterRules> {
  requirePermission(ctx, 'rosters.view');
  return rosterRulesForPay(ctx);
}

/**
 * The same rules for working out pay, whatever the caller may see of rosters: whoever runs payroll
 * must pay the business's weekend and public-holiday loadings, or people are underpaid. The
 * database lets every member read these settings.
 */
export async function rosterRulesForPay(ctx: TenantContext): Promise<RosterRules> {
  return withRls(ctx, async (tx) => {
    const [settings] = await tx
      .select()
      .from(workforceSettings)
      .where(eq(workforceSettings.tenantId, ctx.tenantId))
      .limit(1);
    const holidays = await tx
      .select({ id: publicHolidays.id, day: publicHolidays.day, name: publicHolidays.name })
      .from(publicHolidays)
      .where(eq(publicHolidays.tenantId, ctx.tenantId))
      .orderBy(asc(publicHolidays.day));
    return {
      loadings: settings
        ? {
            saturday: Number(settings.saturdayLoading),
            sunday: Number(settings.sundayLoading),
            publicHoliday: Number(settings.publicHolidayLoading),
          }
        : ORDINARY_LOADINGS,
      breakRules: settings ? settings.breakRules : DEFAULT_BREAK_RULES,
      tradesLate: settings?.tradesLate ?? false,
      holidays,
    };
  });
}

/** The one contract each person is on that day. */
function inForce<
  T extends { userId: string | null; status: string; startDate: string; acceptedAt: Date | null },
>(rows: T[], day: string): T[] {
  return [...new Set(rows.map((row) => row.userId))].flatMap(
    (userId) =>
      agreementOn(
        rows.filter((row) => row.userId === userId),
        day,
      ) ?? [],
  );
}

/**
 * Each person's hourly rate from the contract in force on `day`, for costing shifts. Pay is
 * only for whoever manages employee records, so everyone else gets null and sees no cost.
 */
export async function listRosterRates(
  ctx: TenantContext,
  day?: string,
): Promise<RosterRates | null> {
  if (!hasPermission(ctx, 'rosters.manage')) return null;
  return listPayRates(ctx, day);
}

/**
 * Pay rates for costing hours, for whoever manages employee records; null for anyone else. They
 * are the ones in force on `day`, which is today unless the hours are from another period.
 */
export async function listPayRates(
  ctx: TenantContext,
  day = zonedToday(ctx.tenant.timezone),
): Promise<RosterRates | null> {
  if (!hasPermission(ctx, 'employees.manage')) return null;
  const { rows, awardRates } = await withRls(ctx, async (tx) => ({
    awardRates: await readAwardRates(tx, ctx.tenantId),
    rows: await tx
      .select({
        id: employmentContracts.id,
        userId: employees.userId,
        status: employmentContracts.status,
        startDate: employmentContracts.startDate,
        acceptedAt: employmentContracts.acceptedAt,
        payBasis: employmentContracts.payBasis,
        payRate: employmentContracts.payRate,
        rateSchedule: employmentContracts.rateSchedule,
        awardCode: employmentContracts.awardCode,
        awardName: employmentContracts.awardName,
        classification: employmentContracts.classification,
        classificationRef: employmentContracts.classificationRef,
        belowMinimumReason: employmentContracts.belowMinimumReason,
        employmentType: employmentContracts.employmentType,
        dateOfBirth: employees.dateOfBirth,
      })
      .from(employmentContracts)
      .innerJoin(
        employees,
        and(
          eq(employees.tenantId, employmentContracts.tenantId),
          eq(employees.id, employmentContracts.employeeId),
        ),
      )
      .where(
        and(
          eq(employmentContracts.tenantId, ctx.tenantId),
          eq(employmentContracts.status, 'accepted'),
          isNull(employmentContracts.deletedAt),
          isNull(employees.deletedAt),
          isNotNull(employees.userId),
        ),
      )
      .orderBy(desc(employmentContracts.acceptedAt)),
  }));
  const rates: RosterRates = {};
  const today = zonedToday(ctx.tenant.timezone);
  for (const agreed of inForce(rows, day)) {
    const row = withRatesOn(agreed, awardRates, day);
    // An annual salary means roster hours are not what is paid.
    if (!row.userId || row.payBasis !== 'hourly') continue;
    const schedule = row.rateSchedule;
    rates[row.userId] = {
      hourly: row.payRate,
      loadings: dayLoadings(schedule?.dayRates ?? null),
      ...(schedule && row.employmentType !== 'contractor' && awardInterpreter(row.awardCode)
        ? {
            award: {
              code: schedule.awardCode,
              employment: row.employmentType,
              schedule,
              // Eighteen years before today, as a date: anyone born after it is under 18.
              under18: row.dateOfBirth
                ? row.dateOfBirth > `${Number(today.slice(0, 4)) - 18}${today.slice(4)}`
                : false,
            },
          }
        : {}),
    };
  }
  return rates;
}

/** Pending and approved time away that overlaps the given days, as far as the person may see. */
export async function listRosterLeave(
  ctx: TenantContext,
  from: string,
  to: string,
): Promise<RosterLeave[]> {
  requirePermission(ctx, 'rosters.view');
  if (!hasFeature(ctx, 'timeoff')) return [];
  const rows = await withRls(ctx, (tx) =>
    tx
      .select({
        userId: leaveRequests.userId,
        startsOn: leaveRequests.startsOn,
        endsOn: leaveRequests.endsOn,
        status: leaveRequests.status,
        typeName: leaveTypes.name,
      })
      .from(leaveRequests)
      .innerJoin(
        leaveTypes,
        and(
          eq(leaveTypes.tenantId, leaveRequests.tenantId),
          eq(leaveTypes.id, leaveRequests.leaveTypeId),
        ),
      )
      .where(
        and(
          eq(leaveRequests.tenantId, ctx.tenantId),
          inArray(leaveRequests.status, ['pending', 'approved']),
          lte(leaveRequests.startsOn, to),
          gte(leaveRequests.endsOn, from),
        ),
      ),
  );
  return rows.map((row) => ({ ...row, status: row.status as RosterLeave['status'] }));
}

/**
 * Contracted weekly hours of full- and part-time staff, from the contract in force on `day`, for
 * the roster agent's "contracted hours first" (ADR-079). Casuals and contractors have none.
 * Contracts are employee records, so only someone who manages them gets an answer.
 */
export async function listContractedMinutes(
  ctx: TenantContext,
  day = zonedToday(ctx.tenant.timezone),
): Promise<Record<string, number> | null> {
  if (!hasPermission(ctx, 'rosters.manage') || !hasPermission(ctx, 'employees.manage')) {
    return null;
  }
  const rows = await withRls(ctx, (tx) =>
    tx
      .select({
        userId: employees.userId,
        status: employmentContracts.status,
        startDate: employmentContracts.startDate,
        acceptedAt: employmentContracts.acceptedAt,
        employmentType: employmentContracts.employmentType,
        hoursPerWeek: employmentContracts.hoursPerWeek,
      })
      .from(employmentContracts)
      .innerJoin(
        employees,
        and(
          eq(employees.tenantId, employmentContracts.tenantId),
          eq(employees.id, employmentContracts.employeeId),
        ),
      )
      .where(
        and(
          eq(employmentContracts.tenantId, ctx.tenantId),
          eq(employmentContracts.status, 'accepted'),
          isNull(employmentContracts.deletedAt),
          isNull(employees.deletedAt),
          isNotNull(employees.userId),
        ),
      )
      .orderBy(desc(employmentContracts.acceptedAt)),
  );
  const minutes: Record<string, number> = {};
  for (const row of inForce(rows, day)) {
    if (!row.userId) continue;
    if (row.employmentType !== 'full_time' && row.employmentType !== 'part_time') continue;
    const hours = Number(row.hoursPerWeek ?? 0);
    if (hours > 0) minutes[row.userId] = Math.round(hours * 60);
  }
  return minutes;
}

/** The latest rosters that end before `before`, newest first, to copy one from. */
export async function listEarlierRosters(
  ctx: TenantContext,
  before: string,
  limit = 8,
): Promise<RosterSummary[]> {
  requirePermission(ctx, 'rosters.manage');
  return withRls(ctx, (tx) =>
    tx
      .select(summary)
      .from(rosters)
      .where(
        and(
          eq(rosters.tenantId, ctx.tenantId),
          isNull(rosters.deletedAt),
          lt(rosters.endsOn, before),
        ),
      )
      .orderBy(desc(rosters.startsOn))
      .limit(limit),
  );
}

export type UpcomingShift = {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  overnight: boolean;
  breakMinutes: number;
  note: string | null;
};

/**
 * The signed-in person's own published shifts that have not ended yet, soonest first, for their
 * phone (the kiosk, ADR-116). Unpublished shifts are never shown to the person on them.
 */
export async function listMyUpcomingShifts(
  ctx: TenantContext,
  limit = 10,
): Promise<UpcomingShift[]> {
  requirePermission(ctx, 'rosters.view');
  const rows = await withRls(ctx, (tx) =>
    tx
      .select({
        id: rosterShifts.id,
        startsAt: rosterShifts.startsAt,
        endsAt: rosterShifts.endsAt,
        breakMinutes: rosterShifts.breakMinutes,
        note: rosterShifts.note,
      })
      .from(rosterShifts)
      .where(
        and(
          eq(rosterShifts.tenantId, ctx.tenantId),
          eq(rosterShifts.userId, ctx.userId),
          isNull(rosterShifts.deletedAt),
          isNotNull(rosterShifts.publishedAt),
          gte(rosterShifts.endsAt, new Date()),
        ),
      )
      .orderBy(asc(rosterShifts.startsAt))
      .limit(limit),
  );
  const timezone = ctx.tenant.timezone;
  return rows.map((row) => {
    const start = instantToZoned(timezone, row.startsAt);
    const end = instantToZoned(timezone, row.endsAt);
    return {
      id: row.id,
      date: start.date,
      startTime: start.time,
      endTime: end.time,
      overnight: end.date !== start.date,
      breakMinutes: row.breakMinutes,
      note: row.note,
    };
  });
}

/**
 * The person's own published shifts as instants, for their calendar feed (ADR-117): from a week
 * back to everything ahead that is published.
 */
export async function listMyShiftsForCalendar(
  ctx: TenantContext,
  limit = 300,
): Promise<
  { id: string; startsAt: Date; endsAt: Date; breakMinutes: number; note: string | null }[]
> {
  requirePermission(ctx, 'rosters.view');
  return withRls(ctx, (tx) =>
    tx
      .select({
        id: rosterShifts.id,
        startsAt: rosterShifts.startsAt,
        endsAt: rosterShifts.endsAt,
        breakMinutes: rosterShifts.breakMinutes,
        note: rosterShifts.note,
      })
      .from(rosterShifts)
      .where(
        and(
          eq(rosterShifts.tenantId, ctx.tenantId),
          eq(rosterShifts.userId, ctx.userId),
          isNull(rosterShifts.deletedAt),
          isNotNull(rosterShifts.publishedAt),
          gte(rosterShifts.endsAt, new Date(Date.now() - 7 * 86_400_000)),
        ),
      )
      .orderBy(asc(rosterShifts.startsAt))
      .limit(limit),
  );
}

/** The person's own published shifts that start between two days, for the calendar (ADR-141). */
export async function listMyShiftsBetween(
  ctx: TenantContext,
  from: string,
  to: string,
): Promise<{ id: string; startsAt: Date; endsAt: Date }[]> {
  requirePermission(ctx, 'rosters.view');
  const zone = ctx.tenant.timezone;
  return withRls(ctx, (tx) =>
    tx
      .select({ id: rosterShifts.id, startsAt: rosterShifts.startsAt, endsAt: rosterShifts.endsAt })
      .from(rosterShifts)
      .where(
        and(
          eq(rosterShifts.tenantId, ctx.tenantId),
          eq(rosterShifts.userId, ctx.userId),
          isNull(rosterShifts.deletedAt),
          isNotNull(rosterShifts.publishedAt),
          gte(rosterShifts.startsAt, zonedDateToInstant(zone, from)),
          lt(rosterShifts.startsAt, zonedDateToInstant(zone, addDaysToDate(to, 1))),
        ),
      )
      .orderBy(asc(rosterShifts.startsAt)),
  );
}
