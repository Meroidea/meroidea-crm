import 'server-only';

import { sql, type SQL } from 'drizzle-orm';

import type { AnalyticsRange, DateSpan, DayValue } from '@/lib/analytics-range';
import { addDaysToDate, daysBetweenDates, zonedDateToInstant } from '@/lib/dates';
import { FEATURES, type FeatureKey } from '@/lib/features';
import { OPEN_TENANT_STATUSES } from '@/lib/tenant/status';
import { PLATFORM_TIMEZONE } from '@/modules/website-analytics/queries';
import { adminDb } from '@/server/db/admin';
import type { PlatformAdmin } from '@/server/platform';

import { FEATURE_RECORDS } from './feature-records';

/*
 * How much each business uses Meroidea (ADR-149), counted from the audit log it already keeps.
 * Counts only: nothing here names a person, a record or what was changed, so the console learns
 * whether a business is getting value without reading its data. Like the rest of the console it
 * crosses every business, so it uses the privileged connection and takes the verified
 * PlatformAdmin. People who only look are not in the audit log, and so not in these figures.
 */

/** Days without a recorded change after which a business is worth a call. */
export const QUIET_AFTER_DAYS = 14;

export type UsageState = 'never' | 'quiet' | 'active';

export type BusinessUsage = {
  id: string;
  name: string;
  activePeople: number;
  changes: number;
  previousChanges: number;
  /** The last day anyone there recorded something, ever. */
  lastActive: string | null;
  state: UsageState;
};

export type FeatureUsage = { key: FeatureKey; label: string; on: number; used: number };

export type PlatformUsage = {
  businesses: BusinessUsage[];
  activeBusinesses: number;
  previousActiveBusinesses: number;
  activePeople: number;
  previousActivePeople: number;
  changes: DayValue[];
  previousChanges: DayValue[];
  features: FeatureUsage[];
};

/** Rows made by a business's own people: not by us, a link, an integration or a support visit. */
const byItsPeople = sql`
  l.actor_type = 'user' and l.actor_user_id is not null
  -- Written while the business was being set up, before anyone used it.
  and not (l.entity_type = 'tenant' and l.action = 'create')
  and not exists (
    select 1 from tenant_memberships s
    where s.tenant_id = l.tenant_id and s.user_id = l.actor_user_id and s.is_support)`;

const openBusinesses = sql`t.status in (${sql.join(
  OPEN_TENANT_STATUSES.map((status) => sql`${status}`),
  sql`, `,
)})`;

const within = (span: DateSpan): SQL => {
  const start = zonedDateToInstant(PLATFORM_TIMEZONE, span.from).toISOString();
  const end = zonedDateToInstant(PLATFORM_TIMEZONE, addDaysToDate(span.to, 1)).toISOString();
  return sql`l.created_at >= ${start}::timestamptz and l.created_at < ${end}::timestamptz`;
};

async function rows<T>(query: SQL): Promise<T[]> {
  return (await adminDb().execute(query)) as unknown as T[];
}

const people = (span: DateSpan) =>
  rows<{ businesses: number; people: number }>(sql`
    select count(distinct l.tenant_id)::int as businesses,
           count(distinct l.actor_user_id)::int as people
    from audit_logs l join tenants t on t.id = l.tenant_id
    where ${openBusinesses} and ${byItsPeople} and ${within(span)}`);

const changesByDay = (span: DateSpan) =>
  rows<DayValue>(sql`
    select to_char(l.created_at at time zone ${PLATFORM_TIMEZONE}, 'YYYY-MM-DD') as day,
           count(*)::int as value
    from audit_logs l join tenants t on t.id = l.tenant_id
    where ${openBusinesses} and ${byItsPeople} and ${within(span)}
    group by 1`);

const STATE_ORDER: Record<UsageState, number> = { never: 0, quiet: 1, active: 2 };

export async function getPlatformUsage(
  _admin: PlatformAdmin,
  range: AnalyticsRange,
): Promise<PlatformUsage> {
  const [businesses, [now], [before], changes, previousChanges, used] = await Promise.all([
    rows<Omit<BusinessUsage, 'state'> & { features: string[] }>(sql`
      select t.id, t.name, t.features,
        coalesce(a.people, 0) as "activePeople",
        coalesce(a.changes, 0) as changes,
        coalesce(b.changes, 0) as "previousChanges",
        (select to_char(l.created_at at time zone ${PLATFORM_TIMEZONE}, 'YYYY-MM-DD')
          from audit_logs l where l.tenant_id = t.id and ${byItsPeople}
          order by l.created_at desc limit 1) as "lastActive"
      from tenants t
      left join (
        select l.tenant_id, count(*)::int as changes, count(distinct l.actor_user_id)::int as people
        from audit_logs l where ${byItsPeople} and ${within(range)} group by 1
      ) a on a.tenant_id = t.id
      left join (
        select l.tenant_id, count(*)::int as changes
        from audit_logs l where ${byItsPeople} and ${within(range.previous)} group by 1
      ) b on b.tenant_id = t.id
      where ${openBusinesses}`),
    people(range),
    people(range.previous),
    changesByDay(range),
    changesByDay(range.previous),
    rows<{ id: string; type: string }>(sql`
      select distinct l.tenant_id as id, l.entity_type as type
      from audit_logs l join tenants t on t.id = l.tenant_id
      where ${openBusinesses} and ${byItsPeople} and ${within(range)}`),
  ]);

  const stateOf = (lastActive: string | null): UsageState =>
    lastActive === null
      ? 'never'
      : daysBetweenDates(lastActive, range.to) >= QUIET_AFTER_DAYS
        ? 'quiet'
        : 'active';

  const usedTypes = new Map<string, Set<string>>();
  for (const { id, type } of used) {
    usedTypes.set(id, (usedTypes.get(id) ?? new Set()).add(type));
  }
  const features = FEATURES.flatMap(({ key, label }) => {
    const records = FEATURE_RECORDS[key];
    if (!records) return [];
    const having = businesses.filter((business) => business.features.includes(key));
    if (having.length === 0) return [];
    const using = having.filter((business) =>
      records.some((record) => usedTypes.get(business.id)?.has(record)),
    );
    return [{ key, label, on: having.length, used: using.length }];
  });

  return {
    businesses: businesses
      .map((business) => ({
        id: business.id,
        name: business.name,
        activePeople: business.activePeople,
        changes: business.changes,
        previousChanges: business.previousChanges,
        lastActive: business.lastActive,
        state: stateOf(business.lastActive),
      }))
      // Those that may need help first, then the busiest.
      .sort(
        (a, b) =>
          STATE_ORDER[a.state] - STATE_ORDER[b.state] ||
          b.changes - a.changes ||
          a.name.localeCompare(b.name),
      ),
    activeBusinesses: now?.businesses ?? 0,
    previousActiveBusinesses: before?.businesses ?? 0,
    activePeople: now?.people ?? 0,
    previousActivePeople: before?.people ?? 0,
    changes,
    previousChanges,
    features: features.sort((a, b) => a.used / a.on - b.used / b.on || b.on - a.on),
  };
}
