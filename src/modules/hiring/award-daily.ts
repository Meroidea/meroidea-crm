import 'server-only';

import { and, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';

import {
  employees,
  employmentContracts,
  notifications,
  rolePermissions,
  tenantMemberships,
  tenants,
} from '@/db/schema';
import { zonedToday } from '@/lib/dates';
import { BUSINESS_TYPES } from '@/lib/features';
import { OPEN_TENANT_STATUSES } from '@/lib/tenant/status';
import { adminDb } from '@/server/db/admin';
import {
  isFairWorkConfigured,
  refreshAwardCopies,
  saidBy,
  type AwardCopyResult,
} from '@/server/fair-work';

import { recordAwardRun } from './award-run-status';
import { refreshRatesFor, type Session } from './award-sync';

/** One notice for each person who manages staff, however many people it is about. */
async function tellManagers(
  tenantId: string,
  notice: { type: string; title: string; url: string; dedupeKey: string },
): Promise<void> {
  const managers = await adminDb()
    .selectDistinct({ userId: tenantMemberships.userId })
    .from(tenantMemberships)
    .innerJoin(
      rolePermissions,
      and(
        eq(rolePermissions.tenantId, tenantMemberships.tenantId),
        eq(rolePermissions.roleId, tenantMemberships.roleId),
        eq(rolePermissions.permission, 'employees.manage'),
      ),
    )
    .where(
      and(
        eq(tenantMemberships.tenantId, tenantId),
        eq(tenantMemberships.status, 'active'),
        eq(tenantMemberships.isSupport, false),
      ),
    );
  if (managers.length === 0) return;
  await adminDb()
    .insert(notifications)
    .values(managers.map(({ userId }) => ({ tenantId, userId, ...notice })))
    .onConflictDoNothing();
}

export type AwardRatesRun = {
  copies: AwardCopyResult | null;
  people: number;
  changed: number;
  needLevel: number;
  failed: number;
  /** People not reached before the time ran out. */
  notReached: number;
};

/** The daily run (vercel.json): our copy of the pay database first, then everyone's rates. */
export async function runDailyAwardRates(options: {
  copyMs: number;
  deadlineMs: number;
  /** One business only, for a test. */
  tenantId?: string;
  /** Shorter waits after a refusal, for a test. */
  waits?: number[];
}): Promise<AwardRatesRun> {
  const until = Date.now() + options.deadlineMs;
  const run: AwardRatesRun = {
    copies: null,
    people: 0,
    changed: 0,
    needLevel: 0,
    failed: 0,
    notReached: 0,
  };
  const db = adminDb();
  const used = (await db.execute(sql`
    select distinct award_code as code from employment_contracts
      where award_code is not null and deleted_at is null
    union select distinct award_code from employee_award_rates`)) as unknown as { code: string }[];
  if (isFairWorkConfigured()) {
    try {
      run.copies = await refreshAwardCopies({
        deadlineMs: options.copyMs,
        waits: options.waits,
        inUse: [
          ...used.map((row) => row.code),
          ...BUSINESS_TYPES.flatMap((type) => (type.award ? [type.award.code] : [])),
        ],
      });
      await recordAwardRun({ failed: run.copies.failed, reason: run.copies.reason });
    } catch (cause) {
      await recordAwardRun({ failed: [], reason: saidBy(cause) });
      // Their service is down: everyone's rates are still read from the copy we hold.
      console.error('[award-rates] copy not refreshed', {
        name: cause instanceof Error ? cause.name : typeof cause,
      });
    }
  }

  const people = await db
    .selectDistinct({
      tenantId: employees.tenantId,
      employeeId: employees.id,
      timezone: tenants.timezone,
    })
    .from(employees)
    .innerJoin(tenants, eq(tenants.id, employees.tenantId))
    .innerJoin(
      employmentContracts,
      and(
        eq(employmentContracts.tenantId, employees.tenantId),
        eq(employmentContracts.employeeId, employees.id),
        eq(employmentContracts.status, 'accepted'),
        isNotNull(employmentContracts.acceptedAt),
        isNull(employmentContracts.deletedAt),
      ),
    )
    .where(
      and(
        isNull(employees.deletedAt),
        ne(employees.status, 'ended'),
        sql`coalesce(${tenants.defaultCountry}, 'AU') = 'AU'`,
        inArray(tenants.status, OPEN_TENANT_STATUSES),
        sql`'staff' = any(${tenants.features})`,
        options.tenantId ? eq(tenants.id, options.tenantId) : undefined,
      ),
    )
    .orderBy(employees.tenantId);

  const session: Session = (work) => db.transaction(work);
  const byTenant = new Map<string, { changed: Set<string>; needLevel: Set<string>; on: string }>();
  for (const [index, person] of people.entries()) {
    if (Date.now() > until) {
      run.notReached = people.length - index;
      break;
    }
    run.people += 1;
    const news = byTenant.get(person.tenantId) ?? {
      changed: new Set<string>(),
      needLevel: new Set<string>(),
      on: zonedToday(person.timezone),
    };
    byTenant.set(person.tenantId, news);
    try {
      const result = await refreshRatesFor(session, { ...person, actorId: null });
      if (result.needsLevel) news.needLevel.add(person.employeeId);
      if (result.changes.some((change) => change.reason !== 'first_read')) {
        news.changed.add(person.employeeId);
      }
    } catch (cause) {
      run.failed += 1;
      console.error('[award-rates] person not checked', {
        employeeId: person.employeeId,
        name: cause instanceof Error ? cause.name : typeof cause,
      });
    }
  }
  const linkTo = (ids: Set<string>) =>
    ids.size === 1 ? `/staff/${[...ids][0]}?section=pay` : '/staff';
  for (const [tenantId, { changed, needLevel, on }] of byTenant) {
    run.changed += changed.size;
    run.needLevel += needLevel.size;
    if (changed.size > 0) {
      await tellManagers(tenantId, {
        type: 'award_rates_changed',
        title:
          changed.size === 1
            ? 'One person’s award pay rates have changed'
            : `Award pay rates have changed for ${changed.size} people`,
        url: linkTo(changed),
        dedupeKey: `award-rates:${on}`,
      });
    }
    if (needLevel.size > 0) {
      await tellManagers(tenantId, {
        type: 'award_level_needed',
        title:
          needLevel.size === 1
            ? 'Confirm one person’s award level so their pay rates can be read'
            : `Confirm the award level of ${needLevel.size} people so their pay rates can be read`,
        url: linkTo(needLevel),
        // Said again when the list changes, not every day.
        dedupeKey: `award-level:${[...needLevel].sort().join(',')}`.slice(0, 400),
      });
    }
  }
  return run;
}
