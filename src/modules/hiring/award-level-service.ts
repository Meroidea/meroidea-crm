import 'server-only';

import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm';

import { employees, employmentContracts, roles, tenantMemberships, users } from '@/db/schema';
import { zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { hasFeature, requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';
import {
  getAwardRates,
  isFairWorkConfigured,
  listClassifications,
  searchAwards,
  type AwardOption,
  type ClassificationOption,
} from '@/server/fair-work';

import { ageAt, ageProblem, classificationsFor, monthsBetween } from './award-choice';
import { awardRatesOn, hourlyRateNow, type AwardRateReason } from './award-in-force';
import type { AwardRateSchedule } from './award-rates';
import { levelInForce, readAwardRates, record, refreshRatesFor, type Session } from './award-sync';
import type { EmploymentType } from './compliance';
import { getHiringDefaults } from './hiring-defaults';
import { agreementOn } from './pay-changes';
import type { AwardLevelInput } from './schemas';

/*
 * What a person does about award rates (ADR-140): check them again now, confirm a level that could
 * not be worked out, see who still needs one, and read their own.
 */

const asPerson =
  (ctx: TenantContext): Session =>
  (work) =>
    withRls(ctx, work);

async function loadPerson(ctx: TenantContext, employeeId: string) {
  requirePermission(ctx, 'employees.manage');
  const found = await withRls(ctx, async (tx) => {
    const [employee] = await tx
      .select()
      .from(employees)
      .where(
        and(
          eq(employees.tenantId, ctx.tenantId),
          eq(employees.id, employeeId),
          isNull(employees.deletedAt),
        ),
      )
      .limit(1);
    if (!employee) return null;
    const contracts = await tx
      .select()
      .from(employmentContracts)
      .where(
        and(
          eq(employmentContracts.tenantId, ctx.tenantId),
          eq(employmentContracts.employeeId, employeeId),
          eq(employmentContracts.status, 'accepted'),
          isNull(employmentContracts.deletedAt),
        ),
      );
    return { employee, contracts, rows: await readAwardRates(tx, ctx.tenantId, [employeeId]) };
  });
  if (!found) throw new AppError('NOT_FOUND', 'That person was not found.');
  const today = zonedToday(ctx.tenant.timezone);
  const contract = agreementOn(found.contracts, today);
  const workingSince = found.contracts.map((row) => row.startDate).sort()[0] ?? today;
  const day = contract && contract.startDate > today ? contract.startDate : today;
  return { ...found, contract, workingSince, day };
}

/** Reads someone's award rates now rather than waiting for the daily check. */
export async function refreshAwardRates(
  ctx: TenantContext,
  employeeId: string,
): Promise<{ changed: boolean; needsLevel: string | null; needsLevelSince: string | null }> {
  const { employee, contract } = await loadPerson(ctx, employeeId);
  if (!contract) throw new AppError('CONFLICT', 'They have no accepted contract yet.');
  if (contract.employmentType === 'contractor') {
    throw new AppError('CONFLICT', 'Award rates apply to employees, not contractors.');
  }
  if (!isFairWorkConfigured()) {
    throw new AppError('CONFLICT', 'The Fair Work pay database is not connected to this system.');
  }
  const outcome = await refreshRatesFor(asPerson(ctx), {
    tenantId: ctx.tenantId,
    timezone: ctx.tenant.timezone,
    employeeId: employee.id,
    actorId: ctx.userId,
  });
  return {
    changed: outcome.changes.length > 0,
    needsLevel: outcome.needsLevel,
    needsLevelSince: outcome.needsLevelSince,
  };
}

export type AwardLevelChoice = {
  award: AwardOption | null;
  levels: ClassificationOption[];
  /** The levels' rates are before casual loading, which the form then says. */
  casual: boolean;
  /** The level their position or the wording on their contract points to; the admin confirms it. */
  suggestedRef: string | null;
};

const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Where to start when a level has to be confirmed: their award, its levels, and the likely one. */
export async function getAwardLevelChoice(
  ctx: TenantContext,
  employeeId: string,
): Promise<AwardLevelChoice> {
  const { employee, contract, rows, workingSince, day } = await loadPerson(ctx, employeeId);
  const casual = contract?.employmentType === 'casual';
  const none = { award: null, levels: [], casual, suggestedRef: null };
  if (!contract || !isFairWorkConfigured()) return none;
  const defaults = await getHiringDefaults(ctx);
  const now = levelInForce(contract, awardRatesOn(rows, contract.id, '9999-12-31'));
  const code = now?.awardCode ?? contract.awardCode;
  const award =
    code && /^MA\d{6}$/i.test(code)
      ? { code: code.toUpperCase(), name: now?.awardName ?? contract.awardName ?? code }
      : ((contract.awardName ? (await searchAwards(contract.awardName))[0] : null) ??
        defaults.award);
  if (!award) return none;

  const levels = classificationsFor(
    await listClassifications(award.code, day),
    ageAt(employee.dateOfBirth, day),
    Math.max(0, monthsBetween(workingSince, day)),
  );
  const sameJob = defaults.positions.find(
    (position) =>
      position.award.code === award.code && words(position.title) === words(contract.positionTitle),
  );
  const typed = words(contract.classification ?? '');
  const worded = typed
    ? levels.filter((level) => ` ${words(level.label)} `.includes(` ${typed} `))
    : [];
  const suggested =
    // Their own contract's wording first; what someone else in the job was given is second best.
    (worded.length === 1 ? worded[0] : undefined) ??
    levels.find((level) => level.ref === sameJob?.classificationRef);
  return { award, levels, casual, suggestedRef: suggested?.ref ?? null };
}

/**
 * Records the award level an admin says someone is on, where the contract has none to read rates
 * by. It never changes the contract: a level that was agreed is changed with their pay conditions.
 */
export async function confirmAwardLevel(
  ctx: TenantContext,
  input: AwardLevelInput,
): Promise<{ effectiveFrom: string }> {
  const { employee, contract, rows, workingSince, day } = await loadPerson(ctx, input.employeeId);
  if (!contract || contract.employmentType === 'contractor' || employee.status === 'ended') {
    throw new AppError('CONFLICT', 'They have no current employment contract.');
  }
  let outgrownOn: string | null = null;
  if (contract.classificationRef || awardRatesOn(rows, contract.id, '9999-12-31')) {
    const { needsLevel, needsLevelSince } = await refreshAwardRates(ctx, employee.id);
    if (!needsLevel) {
      throw new AppError(
        'CONFLICT',
        'Their award level is already recorded. Change their pay conditions to change it.',
      );
    }
    outgrownOn = needsLevelSince;
  }
  const award = (await searchAwards(input.awardCode)).find((row) => row.code === input.awardCode);
  const level = (await listClassifications(input.awardCode, day)).find(
    (row) => row.ref === input.classificationRef,
  );
  const schedule =
    award && level
      ? await getAwardRates(award.code, level.ref, contract.employmentType, day)
      : null;
  if (!award || !level || !schedule) {
    throw new AppError('VALIDATION', 'Choose an award level from the list.', {
      classificationRef: ['Choose their award level'],
    });
  }
  const problem = ageProblem(
    level,
    ageAt(employee.dateOfBirth, day),
    monthsBetween(workingSince, day),
  );
  if (problem) throw new AppError('VALIDATION', `${problem}.`, { classificationRef: [problem] });

  const latest = awardRatesOn(rows, contract.id, '9999-12-31');
  // From the day they outgrew a junior rate, or else from when the award's rates apply, so a pay
  // period still to be paid uses them too.
  const effectiveFrom = [
    contract.startDate,
    outgrownOn ?? schedule.operativeFrom ?? '',
    latest?.effectiveFrom ?? '',
  ]
    .sort()
    .at(-1)!;
  await withRls(ctx, (tx) =>
    record(
      tx,
      {
        tenantId: ctx.tenantId,
        employeeId: employee.id,
        contractId: contract.id,
        reason: 'confirmed',
        effectiveFrom,
      },
      {
        awardCode: award.code,
        awardName: award.name,
        classificationRef: level.ref,
        classification: level.label,
      },
      schedule,
      employee,
      contract,
      ctx.userId,
    ),
  );
  return { effectiveFrom };
}

export type PayGaps = {
  /** Current employees with no award level to read rates by. */
  withoutLevel: { employeeId: string; name: string }[];
  /** People with a login who have no staff profile, so no pay conditions at all. */
  withoutProfile: { userId: string; name: string }[];
};

/** Whose pay can't be shown yet, whichever way they joined. */
export async function listPayGaps(ctx: TenantContext): Promise<PayGaps> {
  requirePermission(ctx, 'employees.manage');
  const today = zonedToday(ctx.tenant.timezone);
  return withRls(ctx, async (tx) => {
    const people = await tx
      .select({
        employeeId: employees.id,
        firstName: employees.firstName,
        lastName: employees.lastName,
        preferredName: employees.preferredName,
        id: employmentContracts.id,
        status: employmentContracts.status,
        startDate: employmentContracts.startDate,
        acceptedAt: employmentContracts.acceptedAt,
        employmentType: employmentContracts.employmentType,
        classificationRef: employmentContracts.classificationRef,
      })
      .from(employees)
      .innerJoin(
        employmentContracts,
        and(
          eq(employmentContracts.tenantId, employees.tenantId),
          eq(employmentContracts.employeeId, employees.id),
          eq(employmentContracts.status, 'accepted'),
          isNull(employmentContracts.deletedAt),
        ),
      )
      .where(
        and(
          eq(employees.tenantId, ctx.tenantId),
          isNull(employees.deletedAt),
          eq(employees.status, 'active'),
        ),
      )
      .orderBy(asc(employees.firstName), asc(employees.lastName));
    const rows = await readAwardRates(tx, ctx.tenantId);
    const withoutLevel: PayGaps['withoutLevel'] = [];
    if (ctx.tenant.country === 'AU') {
      for (const employeeId of new Set(people.map((person) => person.employeeId))) {
        const contract = agreementOn(
          people.filter((person) => person.employeeId === employeeId),
          today,
        );
        if (
          contract &&
          contract.employmentType !== 'contractor' &&
          !contract.classificationRef &&
          !rows.some((row) => row.contractId === contract.id)
        ) {
          withoutLevel.push({
            employeeId,
            name: `${contract.preferredName || contract.firstName} ${contract.lastName}`,
          });
        }
      }
    }
    // The owner runs the business and is not necessarily employed by it.
    const withoutProfile = await tx
      .select({ userId: users.id, name: users.fullName })
      .from(tenantMemberships)
      .innerJoin(users, eq(users.id, tenantMemberships.userId))
      .innerJoin(
        roles,
        and(eq(roles.tenantId, tenantMemberships.tenantId), eq(roles.id, tenantMemberships.roleId)),
      )
      .where(
        and(
          eq(tenantMemberships.tenantId, ctx.tenantId),
          eq(tenantMemberships.status, 'active'),
          eq(tenantMemberships.isSupport, false),
          ne(roles.key, 'owner'),
          sql`not exists (select 1 from ${employees} e where e.tenant_id = ${ctx.tenantId}
            and e.user_id = ${tenantMemberships.userId} and e.deleted_at is null)`,
        ),
      )
      .orderBy(asc(users.fullName))
      .limit(100);
    return {
      withoutLevel,
      withoutProfile: withoutProfile.map((row) => ({ ...row, name: row.name ?? 'No name yet' })),
    };
  });
}

/** The login a new staff profile is for, to start the hire form from. */
export async function getMemberToHire(ctx: TenantContext, userId: string) {
  requirePermission(ctx, 'employees.manage');
  const [row] = await withRls(ctx, (tx) =>
    tx
      .select({ id: users.id, name: users.fullName, email: users.email, phone: users.phone })
      .from(tenantMemberships)
      .innerJoin(users, eq(users.id, tenantMemberships.userId))
      .where(
        and(
          eq(tenantMemberships.tenantId, ctx.tenantId),
          eq(tenantMemberships.userId, userId),
          eq(tenantMemberships.status, 'active'),
        ),
      )
      .limit(1),
  );
  return row ?? null;
}

export type MyPayRates = {
  employmentType: EmploymentType;
  positionTitle: string;
  hoursPerWeek: string | null;
  payBasis: 'hourly' | 'annual';
  currency: string;
  /** What they are paid now, and what they agreed to. */
  payRate: string;
  agreedRate: string;
  raised: boolean;
  startDate: string;
  awardName: string | null;
  classification: string | null;
  schedule: AwardRateSchedule | null;
  history: { effectiveFrom: string; reason: AwardRateReason; minimumHourly: string | null }[];
};

type MyConditionsRow = {
  id: string;
  employmentType: EmploymentType;
  positionTitle: string;
  startDate: string;
  acceptedAt: string | null;
  hoursPerWeek: string | null;
  payBasis: 'hourly' | 'annual';
  payRate: string;
  currency: string;
  awardName: string | null;
  classification: string | null;
  belowMinimum: boolean;
  rateSchedule: AwardRateSchedule | null;
};

/** The signed-in person's own pay and award rates; null when they have no accepted contract. */
export async function getMyPayRates(ctx: TenantContext): Promise<MyPayRates | null> {
  if (!hasFeature(ctx, 'staff')) return null;
  const today = zonedToday(ctx.tenant.timezone);
  const { conditions, rows } = await withRls(ctx, async (tx) => {
    const mine = (await tx.execute(sql`
      select contract_id as "id", employee_id as "employeeId",
             employment_type as "employmentType", position_title as "positionTitle",
             start_date::text as "startDate", accepted_at::text as "acceptedAt",
             hours_per_week::text as "hoursPerWeek", pay_basis as "payBasis",
             pay_rate::text as "payRate", currency, award_name as "awardName",
             classification, below_minimum as "belowMinimum", rate_schedule as "rateSchedule"
      from app.my_pay_conditions()`)) as unknown as (MyConditionsRow & { employeeId: string })[];
    return {
      conditions: mine,
      rows: await readAwardRates(tx, ctx.tenantId, [...new Set(mine.map((row) => row.employeeId))]),
    };
  });
  const now = agreementOn(
    conditions.map((row) => ({
      ...row,
      status: 'accepted',
      acceptedAt: row.acceptedAt ? new Date(row.acceptedAt) : null,
    })),
    today,
  );
  if (!now) return null;
  const inForce = awardRatesOn(rows, now.id, today);
  const schedule = inForce?.schedule ?? now.rateSchedule;
  const pay = hourlyRateNow(
    { ...now, belowMinimumReason: now.belowMinimum ? 'recorded' : null },
    schedule,
  );
  return {
    employmentType: now.employmentType,
    positionTitle: now.positionTitle,
    hoursPerWeek: now.hoursPerWeek,
    payBasis: now.payBasis,
    currency: now.currency,
    payRate: pay.rate,
    agreedRate: now.payRate,
    raised: pay.raised,
    startDate: now.startDate,
    awardName: inForce?.awardName ?? now.awardName,
    classification: inForce?.classification ?? now.classification,
    schedule,
    history: rows
      .filter((row) => row.contractId === now.id)
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))
      .map(({ effectiveFrom, reason, schedule: { minimumHourly } }) => ({
        effectiveFrom,
        reason,
        minimumHourly,
      })),
  };
}
