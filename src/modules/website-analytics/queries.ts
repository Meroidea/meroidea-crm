import 'server-only';

import { sql, type SQL } from 'drizzle-orm';

import type { AnalyticsRange, DateSpan, DayValue } from '@/lib/analytics-range';
import { addDaysToDate, zonedDateToInstant } from '@/lib/dates';
import { adminDb } from '@/server/db/admin';
import type { PlatformAdmin } from '@/server/platform';

/*
 * Reading the website's figures (ADR-149). They belong to the platform, so every function takes
 * the verified PlatformAdmin, and days are the platform owner's: Sydney's.
 */
export const PLATFORM_TIMEZONE = 'Australia/Sydney';

export type SourceRow = {
  channel: string | null;
  source: string | null;
  visits: number;
  enquiries: number;
};

export type WebsiteAnalytics = {
  /** The first day anything was counted; null before the first visit. */
  since: string | null;
  visits: DayValue[];
  /** Null when counting began after the period before did, so a comparison would mislead. */
  previousVisits: DayValue[] | null;
  totals: { visits: number; pageViews: number; enquiries: number };
  previous: { visits: number; pageViews: number; enquiries: number } | null;
  steps: { contactSeen: number; formStarted: number };
  sources: SourceRow[];
  campaigns: { campaign: string; visits: number; enquiries: number }[];
  devices: { device: string; visits: number }[];
  countries: { country: string | null; visits: number }[];
};

const within = (span: DateSpan): SQL => {
  const start = zonedDateToInstant(PLATFORM_TIMEZONE, span.from).toISOString();
  const end = zonedDateToInstant(PLATFORM_TIMEZONE, addDaysToDate(span.to, 1)).toISOString();
  return sql`created_at >= ${start}::timestamptz and created_at < ${end}::timestamptz`;
};

async function rows<T>(query: SQL): Promise<T[]> {
  return (await adminDb().execute(query)) as unknown as T[];
}

const visitsByDay = (span: DateSpan) =>
  rows<DayValue>(sql`
    select to_char(created_at at time zone ${PLATFORM_TIMEZONE}, 'YYYY-MM-DD') as day,
           count(*)::int as value
    from website_events where is_visit and ${within(span)} group by 1`);

async function totals(span: DateSpan) {
  const [[events], [enquiries]] = await Promise.all([
    rows<{ visits: number; pageViews: number; contactSeen: number; formStarted: number }>(sql`
      select count(*) filter (where is_visit)::int as visits,
             count(*) filter (where kind = 'page_view')::int as "pageViews",
             count(*) filter (where kind = 'contact_seen')::int as "contactSeen",
             count(*) filter (where kind = 'form_started')::int as "formStarted"
      from website_events where ${within(span)}`),
    rows<{ total: number }>(
      sql`select count(*)::int as total from website_enquiries where ${within(span)}`,
    ),
  ]);
  return {
    visits: events?.visits ?? 0,
    pageViews: events?.pageViews ?? 0,
    contactSeen: events?.contactSeen ?? 0,
    formStarted: events?.formStarted ?? 0,
    enquiries: enquiries?.total ?? 0,
  };
}

export async function getWebsiteAnalytics(
  _admin: PlatformAdmin,
  range: AnalyticsRange,
): Promise<WebsiteAnalytics> {
  const [first] = await rows<{ day: string | null }>(sql`
    select to_char(min(created_at) at time zone ${PLATFORM_TIMEZONE}, 'YYYY-MM-DD') as day
    from website_events`);
  const since = first?.day ?? null;
  // Counting has to have covered the whole period before, or every figure would look like growth.
  const comparable = since !== null && since <= range.previous.from;

  const [now, before, visits, previousVisits, sources, campaigns, devices, countries] =
    await Promise.all([
      totals(range),
      comparable ? totals(range.previous) : null,
      visitsByDay(range),
      comparable ? visitsByDay(range.previous) : null,
      rows<SourceRow>(sql`
        select channel, source, sum(visits)::int as visits, sum(enquiries)::int as enquiries
        from (
          select channel, source, 1 as visits, 0 as enquiries
          from website_events where is_visit and ${within(range)}
          union all
          select channel, source, 0, 1 from website_enquiries where ${within(range)}
        ) arrivals
        group by 1, 2 order by 3 desc, 4 desc, 2`),
      rows<{ campaign: string; visits: number; enquiries: number }>(sql`
        select campaign, sum(visits)::int as visits, sum(enquiries)::int as enquiries
        from (
          select campaign, 1 as visits, 0 as enquiries
          from website_events where is_visit and campaign is not null and ${within(range)}
          union all
          select campaign, 0, 1
          from website_enquiries where campaign is not null and ${within(range)}
        ) arrivals
        group by 1 order by 2 desc, 3 desc, 1 limit 10`),
      rows<{ device: string; visits: number }>(sql`
        select device, count(*)::int as visits
        from website_events where is_visit and ${within(range)} group by 1 order by 2 desc`),
      rows<{ country: string | null; visits: number }>(sql`
        select country, count(*)::int as visits
        from website_events where is_visit and ${within(range)}
        group by 1 order by 2 desc, 1 limit 8`),
    ]);

  const headline = ({ visits: v, pageViews, enquiries }: typeof now) => ({
    visits: v,
    pageViews,
    enquiries,
  });
  return {
    since,
    visits,
    previousVisits,
    totals: headline(now),
    previous: before && headline(before),
    steps: { contactSeen: now.contactSeen, formStarted: now.formStarted },
    sources,
    campaigns,
    devices,
    countries,
  };
}
