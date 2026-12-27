import 'server-only';

import { and, eq, inArray, isNull, ne } from 'drizzle-orm';

import {
  auditLogs,
  employeeAwardRates,
  employees,
  employmentContracts,
  notifications,
} from '@/db/schema';
import { zonedToday } from '@/lib/dates';
import { formatMoney } from '@/lib/format';
import type { Tx } from '@/server/db/with-rls';
import { getAwardRates, listClassifications } from '@/server/fair-work';

import {
  awardRatesOn,
  hourlyRateNow,
  moveForAge,
  sameRates,
  type AwardRateReason,
  type AwardRateRow,
} from './award-in-force';
import { employeeKindOfLabel } from './award-rates';
import { agreementOn } from './pay-changes';

/*
 * Keeps everyone's award rates current (ADR-140). Once a day our copy of the Commission's data is
 * refreshed, then each person's rates are read from it. A difference becomes a new row that takes
 * over from the day it applies, and the person and whoever manages staff are told.
 */

type Contract = typeof employmentContracts.$inferSelect;
type Employee = typeof employees.$inferSelect;
export type RateChange = {
  tenantId: string;
  employeeId: string;
  contractId: string;
  reason: AwardRateReason;
  effectiveFrom: string;
};
export type RatesOutcome = {
  changes: RateChange[];
  /** Someone has to say which award level they are on, and why. */
  needsLevel: string | null;
  /** The day a new level applies from, when they have outgrown a junior rate. */
  needsLevelSince: string | null;
};
/** Runs a piece of database work: as the daily check, or as the admin who asked. */
export type Session = <T>(work: (tx: Tx) => Promise<T>) => Promise<T>;

const later = (...days: (string | null | undefined)[]) =>
  days.reduce<string>((latest, day) => (day && day > latest ? day : latest), '');

export async function readAwardRates(
  tx: Tx,
  tenantId: string,
  employeeIds?: string[],
): Promise<(AwardRateRow & { employeeId: string })[]> {
  if (employeeIds?.length === 0) return [];
  const rows = await tx
    .select({
      employeeId: employeeAwardRates.employeeId,
      contractId: employeeAwardRates.contractId,
      awardCode: employeeAwardRates.awardCode,
      awardName: employeeAwardRates.awardName,
      classificationRef: employeeAwardRates.classificationRef,
      classification: employeeAwardRates.classification,
      schedule: employeeAwardRates.schedule,
      effectiveFrom: employeeAwardRates.effectiveFrom,
      reason: employeeAwardRates.reason,
      createdAt: employeeAwardRates.createdAt,
    })
    .from(employeeAwardRates)
    .where(
      and(
        eq(employeeAwardRates.tenantId, tenantId),
        employeeIds ? inArray(employeeAwardRates.employeeId, employeeIds) : undefined,
      ),
    );
  return rows as (AwardRateRow & { employeeId: string })[];
}

export type LevelInForce = {
  awardCode: string;
  awardName: string;
  classificationRef: string;
  classification: string;
};

/** The award level someone is on: the latest one recorded, or the one their contract was made with. */
export function levelInForce(contract: Contract, row: AwardRateRow | null): LevelInForce | null {
  if (row) return row;
  if (!contract.awardCode || !contract.classificationRef) return null;
  return {
    awardCode: contract.awardCode,
    awardName: contract.awardName ?? contract.awardCode,
    classificationRef: contract.classificationRef,
    classification: contract.classification ?? '',
  };
}

/** The agreements worth keeping current: the one in force and any already signed for later. */
function agreementsToWatch(contracts: Contract[], today: string): Contract[] {
  const now = agreementOn(contracts, today);
  return contracts.filter(
    (contract) =>
      contract.employmentType !== 'contractor' &&
      (contract.id === now?.id || contract.startDate > today),
  );
}

export const NO_LEVEL =
  'No award level is recorded for them, so their minimum rate, penalties and allowances can’t be read.';

/** Reads one person's award rates again, and records them where they have changed. */
export async function refreshRatesFor(
  session: Session,
  who: { tenantId: string; timezone: string; employeeId: string; actorId: string | null },
): Promise<RatesOutcome> {
  const outcome: RatesOutcome = { changes: [], needsLevel: null, needsLevelSince: null };
  const found = await session(async (tx) => {
    const [employee] = await tx
      .select()
      .from(employees)
      .where(
        and(
          eq(employees.tenantId, who.tenantId),
          eq(employees.id, who.employeeId),
          isNull(employees.deletedAt),
          ne(employees.status, 'ended'),
        ),
      )
      .limit(1);
    if (!employee) return null;
    const contracts = await tx
      .select()
      .from(employmentContracts)
      .where(
        and(
          eq(employmentContracts.tenantId, who.tenantId),
          eq(employmentContracts.employeeId, employee.id),
          eq(employmentContracts.status, 'accepted'),
          isNull(employmentContracts.deletedAt),
        ),
      );
    return { employee, contracts, rows: await readAwardRates(tx, who.tenantId, [employee.id]) };
  });
  if (!found) return outcome;

  const { employee, contracts, rows } = found;
  const today = zonedToday(who.timezone);
  const workingSince = contracts.map((contract) => contract.startDate).sort()[0] ?? today;
  for (const contract of agreementsToWatch(contracts, today)) {
    const day = later(today, contract.startDate);
    const row = awardRatesOn(rows, contract.id, '9999-12-31');
    let level = levelInForce(contract, row);
    if (!level) {
      outcome.needsLevel = NO_LEVEL;
      continue;
    }
    const before = row?.schedule ?? contract.rateSchedule;
    let reason: AwardRateReason = before ? 'award_change' : 'first_read';
    let since: string | null = null;

    const kind = before?.employeeKind ?? employeeKindOfLabel(level.classification);
    if (kind === 'junior') {
      const move = moveForAge(
        { ref: level.classificationRef, label: level.classification, kind },
        await listClassifications(level.awardCode, day),
        { dateOfBirth: employee.dateOfBirth, workingSince },
        day,
      );
      if (move.to === 'ask') {
        outcome.needsLevel = move.why;
        outcome.needsLevelSince = move.since;
        continue;
      }
      if (move.to === 'level') {
        level = {
          ...level,
          classificationRef: move.level.ref,
          classification: move.level.label,
        };
        reason = 'birthday';
        since = move.since;
      }
    }

    const schedule = await getAwardRates(
      level.awardCode,
      level.classificationRef,
      contract.employmentType === 'contractor' ? 'full_time' : contract.employmentType,
      day,
    );
    if (!schedule) {
      outcome.needsLevel =
        'The pay database no longer lists their award level. It may have been renamed in the award.';
      continue;
    }
    if (sameRates(before, schedule)) continue;
    // When only an allowance moved, the base rate's own date is already behind us.
    const operative = schedule.operativeFrom;
    const alreadyRead = before?.operativeFrom === operative && reason === 'award_change';
    const change: RateChange = {
      tenantId: who.tenantId,
      employeeId: employee.id,
      contractId: contract.id,
      reason,
      effectiveFrom: later(
        contract.startDate,
        row?.effectiveFrom,
        reason === 'birthday' ? since : alreadyRead ? day : operative,
      ),
    };
    await session((tx) => record(tx, change, level, schedule, employee, contract, who.actorId));
    outcome.changes.push(change);
  }
  return outcome;
}

/** Saves a new set of rates with its log entry, and tells the person whose pay it is. */
export async function record(
  tx: Tx,
  change: RateChange,
  level: LevelInForce,
  schedule: typeof employeeAwardRates.$inferInsert.schedule,
  employee: Employee,
  contract: Contract,
  actorId: string | null,
): Promise<void> {
  await tx.insert(employeeAwardRates).values({
    tenantId: change.tenantId,
    employeeId: change.employeeId,
    contractId: change.contractId,
    awardCode: level.awardCode,
    awardName: level.awardName,
    classificationRef: level.classificationRef,
    classification: level.classification,
    schedule,
    effectiveFrom: change.effectiveFrom,
    reason: change.reason,
    createdBy: actorId,
  });
  await tx.insert(auditLogs).values({
    tenantId: change.tenantId,
    actorUserId: actorId,
    actorType: actorId ? 'user' : 'system',
    action: 'update',
    entityType: 'employee',
    entityId: change.employeeId,
    context: {
      awardRates: change.reason,
      contractId: change.contractId,
      awardCode: level.awardCode,
      classification: level.classification,
      minimumHourly: schedule.minimumHourly,
      effectiveFrom: change.effectiveFrom,
    },
  });
  if (!employee.userId || change.reason === 'first_read') return;
  const now = hourlyRateNow(contract, schedule);
  await tx
    .insert(notifications)
    .values({
      tenantId: change.tenantId,
      userId: employee.userId,
      type: 'my_pay_rates_changed',
      title: 'Your award pay rates have been updated',
      body: now.raised
        ? `Your ordinary hourly rate is now ${formatMoney(now.rate, contract.currency)}.`
        : null,
      url: '/settings/profile#pay-rates',
      dedupeKey: `my-rates:${change.contractId}:${change.effectiveFrom}:${schedule.minimumHourly}`,
    })
    .onConflictDoNothing();
}
