import 'server-only';

import { and, eq, gte, isNull, lt, sql, type SQL } from 'drizzle-orm';

import { contacts, leadSources, opportunities } from '@/db/schema';
import { sumDays, type AnalyticsRange, type DateSpan, type DayValue } from '@/lib/analytics-range';
import type { ChartFormat } from '@/lib/chart-format';
import { addDaysToDate, zonedDateToInstant } from '@/lib/dates';
import { scopeFilter } from '@/lib/permissions/scope';
import { contactScope } from '@/modules/contacts/access';
import { getInvoiceTotals } from '@/modules/invoices/queries';
import { canSeeRevenueTotals } from '@/modules/reports/queries';
import { hasFeature, hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';

/*
 * Insight → Analytics (ADR-149): how the business is going, one area per feature it uses. An area
 * is there only when its feature is on and the person may already see everything it adds up, by
 * the same permission as that area's own page, and each query runs as them under RLS. So a total
 * never says more than the records would, and never passes off a part as the whole; Contacts and
 * Sales, which roles can limit to a person's own or team's, say whose they are.
 *
 * Money is in the business's own currency; anything recorded in another is left out, not added up
 * as if it were the same.
 */

export type InsightTile = {
  label: string;
  value: number;
  /** Undefined: as things stand now, with no period to compare. */
  previous?: number;
  format: ChartFormat;
};

export type InsightArea = {
  key: string;
  title: string;
  description: string;
  /** Where the records behind it are. */
  href: string;
  tiles: InsightTile[];
  trend: { title: string; format: ChartFormat; days: DayValue[]; previousDays: DayValue[] };
  breakdown?: {
    title: string;
    format: ChartFormat;
    rows: { key: string; label: string; value: number }[];
  };
};

export type Insights = {
  areas: InsightArea[];
  /** Titles of areas the person may see that have nothing in either period. */
  empty: string[];
};

const COUNT: ChartFormat = { kind: 'count' };
const HOURS: ChartFormat = { kind: 'hours' };
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const whose = (ctx: TenantContext, permission: 'contacts.view' | 'reports.view') => {
  const grant = ctx.grants.get(permission);
  return grant === 'own' ? 'Yours only' : grant === 'team' ? 'Your team’s' : 'Everyone’s';
};

/** Sums in whole cents, so a long period of small amounts cannot drift. */
const cents = (column: SQL) => sql`(coalesce(sum(${column}), 0) * 100)::bigint::float8 / 100`;
const total = (days: DayValue[]) => Math.round(sumDays(days) * 100) / 100;

async function rows<T>(tx: Tx, query: SQL): Promise<T[]> {
  return (await tx.execute(query)) as unknown as T[];
}

/** Both periods, one after the other: a transaction has one connection. */
async function both<T>(range: AnalyticsRange, read: (span: DateSpan) => Promise<T>) {
  return { now: await read(range), before: await read(range.previous) };
}

export async function getInsights(ctx: TenantContext, range: AnalyticsRange): Promise<Insights> {
  requirePermission(ctx, 'reports.library');
  const timezone = ctx.tenant.timezone;
  const money: ChartFormat = { kind: 'money', currency: ctx.tenant.currency };
  const bounds = (span: DateSpan) => ({
    start: zonedDateToInstant(timezone, span.from),
    end: zonedDateToInstant(timezone, addDaysToDate(span.to, 1)),
  });
  /** An instant column within the period, in the business's own days. */
  const during = (column: SQL, span: DateSpan) => {
    const { start, end } = bounds(span);
    return sql`${column} >= ${start.toISOString()}::timestamptz and ${column} < ${end.toISOString()}::timestamptz`;
  };
  const day = (column: SQL) => sql`to_char(${column} at time zone ${timezone}, 'YYYY-MM-DD')`;
  const mine = sql`tenant_id = ${ctx.tenantId}`;

  const areas = await withRls(ctx, async (tx) => {
    const found: InsightArea[] = [];

    let takings: { now: DayValue[]; before: DayValue[] } | null = null;
    if (hasPermission(ctx, 'sales.view')) {
      const read = (span: DateSpan) =>
        rows<DayValue>(
          tx,
          sql`select to_char(business_date, 'YYYY-MM-DD') as day, ${cents(sql`gross`)} as value
              from daily_sales
              where ${mine} and deleted_at is null and currency = ${ctx.tenant.currency}
                and business_date between ${span.from}::date and ${span.to}::date
              group by 1`,
        );
      takings = await both(range, read);
      const { now, before } = takings;
      // An average over the days that traded, so a day it is closed does not count as a bad one.
      const weekdays = WEEKDAYS.map((label, index) => {
        const traded = now.filter(
          ({ day: date }) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7 === index,
        );
        return {
          key: label,
          label,
          value: traded.length ? Math.round((total(traded) / traded.length) * 100) / 100 : 0,
        };
      }).filter((row) => row.value > 0);
      found.push({
        key: 'takings',
        title: 'Takings',
        description: 'Daily sales including tax',
        href: '/sales',
        tiles: [
          { label: 'Takings', value: total(now), previous: total(before), format: money },
          {
            label: 'Average per trading day',
            value: now.length ? total(now) / now.length : 0,
            previous: before.length ? total(before) / before.length : 0,
            format: money,
          },
        ],
        trend: { title: 'Takings', format: money, days: now, previousDays: before },
        breakdown: { title: 'Average takings by weekday', format: money, rows: weekdays },
      });
    }

    if (hasPermission(ctx, 'timesheets.manage')) {
      const read = (span: DateSpan) =>
        rows<DayValue>(
          tx,
          sql`select ${day(sql`clock_in`)} as day,
                     (sum(greatest(0, extract(epoch from (clock_out - clock_in)) / 60 - break_minutes)) / 60)::float8 as value
              from time_entries
              where ${mine} and deleted_at is null and clock_out is not null
                and status <> 'rejected' and ${during(sql`clock_in`, span)}
              group by 1`,
        );
      const { now, before } = await both(range, read);
      const people = await both(range, async (span) => {
        const [row] = await rows<{ total: number }>(
          tx,
          sql`select count(distinct user_id)::int as total from time_entries
              where ${mine} and deleted_at is null and clock_out is not null
                and status <> 'rejected' and ${during(sql`clock_in`, span)}`,
        );
        return row?.total ?? 0;
      });
      const perHour = (sales: DayValue[], hours: DayValue[]) =>
        sumDays(hours) > 0 ? total(sales) / sumDays(hours) : 0;
      found.push({
        key: 'hours',
        title: 'Hours worked',
        description: 'Finished time records, less breaks. Rejected ones are left out.',
        href: '/timesheets',
        tiles: [
          { label: 'Hours worked', value: sumDays(now), previous: sumDays(before), format: HOURS },
          { label: 'People who worked', value: people.now, previous: people.before, format: COUNT },
          // What a shop or restaurant steers its roster by.
          ...(takings && takings.now.length > 0 && now.length > 0
            ? [
                {
                  label: 'Takings per hour worked',
                  value: perHour(takings.now, now),
                  previous: perHour(takings.before, before),
                  format: money,
                },
              ]
            : []),
        ],
        trend: { title: 'Hours worked', format: HOURS, days: now, previousDays: before },
      });
    }

    if (hasPermission(ctx, 'invoices.manage')) {
      const invoiced = await both(range, (span) =>
        rows<DayValue>(
          tx,
          sql`select to_char(issue_date, 'YYYY-MM-DD') as day, ${cents(sql`total`)} as value
              from invoices
              where ${mine} and status in ('sent', 'paid') and currency = ${ctx.tenant.currency}
                and issue_date between ${span.from}::date and ${span.to}::date
              group by 1`,
        ),
      );
      const received = await both(range, (span) =>
        rows<DayValue>(
          tx,
          sql`select to_char(date, 'YYYY-MM-DD') as day, ${cents(sql`amount`)} as value
              from invoice_payments
              where ${mine} and voided_at is null and currency = ${ctx.tenant.currency}
                and date between ${span.from}::date and ${span.to}::date
              group by 1`,
        ),
      );
      found.push({
        key: 'invoices',
        title: 'Invoices',
        description: 'Invoices sent, by issue date, including tax and before credit notes',
        href: '/invoices',
        tiles: [
          {
            label: 'Invoiced',
            value: total(invoiced.now),
            previous: total(invoiced.before),
            format: money,
          },
          {
            label: 'Payments received',
            value: total(received.now),
            previous: total(received.before),
            format: money,
          },
        ],
        trend: {
          title: 'Invoiced',
          format: money,
          days: invoiced.now,
          previousDays: invoiced.before,
        },
      });
    }

    if (hasPermission(ctx, 'expenses.manage')) {
      const kept = (span: DateSpan) =>
        sql`${mine} and deleted_at is null and status in ('approved', 'reimbursed')
            and currency = ${ctx.tenant.currency}
            and spent_on between ${span.from}::date and ${span.to}::date`;
      const { now, before } = await both(range, (span) =>
        rows<DayValue>(
          tx,
          sql`select to_char(spent_on, 'YYYY-MM-DD') as day, ${cents(sql`amount`)} as value
              from expense_claims where ${kept(span)} group by 1`,
        ),
      );
      const categories = await rows<{ label: string; value: number }>(
        tx,
        sql`select category as label, ${cents(sql`amount`)} as value
            from expense_claims where ${kept(range)} group by 1 order by 2 desc, 1 limit 8`,
      );
      found.push({
        key: 'expenses',
        title: 'Expenses',
        description: 'Approved staff claims, by the day the money was spent',
        href: '/expenses',
        tiles: [
          { label: 'Approved claims', value: total(now), previous: total(before), format: money },
        ],
        trend: { title: 'Expenses', format: money, days: now, previousDays: before },
        breakdown: {
          title: 'By category',
          format: money,
          rows: categories.map((row) => ({ key: row.label, ...row })),
        },
      });
    }

    if (hasPermission(ctx, 'contacts.view')) {
      const { now, before } = await both(range, (span) => {
        const { start, end } = bounds(span);
        return tx
          .select({
            day: sql<string>`${day(sql`${contacts.createdAt}`)}`,
            value: sql<number>`count(*)::int`,
          })
          .from(contacts)
          .where(
            and(
              eq(contacts.tenantId, ctx.tenantId),
              isNull(contacts.deletedAt),
              gte(contacts.createdAt, start),
              lt(contacts.createdAt, end),
              scopeFilter(ctx, 'contacts.view', contacts, contactScope),
            ),
          )
          .groupBy(sql`1`);
      });
      const name = ctx.tenant.labels.contact.plural;
      found.push({
        key: 'contacts',
        title: `New ${name.toLowerCase()}`,
        description: `${whose(ctx, 'contacts.view')}, by the day they were added`,
        href: '/contacts',
        tiles: [{ label: 'Added', value: sumDays(now), previous: sumDays(before), format: COUNT }],
        trend: {
          title: `New ${name.toLowerCase()}`,
          format: COUNT,
          days: now,
          previousDays: before,
        },
      });
    }

    if (hasFeature(ctx, 'opportunities') && hasPermission(ctx, 'reports.view')) {
      const live = and(
        eq(opportunities.tenantId, ctx.tenantId),
        isNull(opportunities.deletedAt),
        scopeFilter(ctx, 'reports.view', opportunities),
      );
      const created = await both(range, (span) => {
        const { start, end } = bounds(span);
        return tx
          .select({
            day: sql<string>`${day(sql`${opportunities.createdAt}`)}`,
            value: sql<number>`count(*)::int`,
          })
          .from(opportunities)
          .where(and(live, gte(opportunities.createdAt, start), lt(opportunities.createdAt, end)))
          .groupBy(sql`1`);
      });
      const closed = await both(range, async (span) => {
        const { start, end } = bounds(span);
        const [row] = await tx
          .select({
            won: sql<number>`count(*) filter (where ${opportunities.status} = 'won')::int`,
            lost: sql<number>`count(*) filter (where ${opportunities.status} = 'lost')::int`,
            value: sql<number>`coalesce(sum(${opportunities.amount}) filter (where ${opportunities.status} = 'won'), 0)::float8`,
          })
          .from(opportunities)
          .where(and(live, gte(opportunities.closedAt, start), lt(opportunities.closedAt, end)));
        return row ?? { won: 0, lost: 0, value: 0 };
      });
      const { start, end } = bounds(range);
      const sources = await tx
        .select({
          label: sql<string>`coalesce(${leadSources.name}, 'Not recorded')`,
          value: sql<number>`count(*)::int`,
        })
        .from(opportunities)
        .leftJoin(
          leadSources,
          and(
            eq(leadSources.tenantId, opportunities.tenantId),
            eq(leadSources.id, opportunities.sourceId),
          ),
        )
        .where(and(live, gte(opportunities.createdAt, start), lt(opportunities.createdAt, end)))
        .groupBy(sql`1`)
        .orderBy(sql`2 desc`, sql`1`)
        .limit(8);
      const name = ctx.tenant.labels.opportunity.plural;
      found.push({
        key: 'opportunities',
        title: name,
        description: `${whose(ctx, 'reports.view')}. Won counts those closed in the period, whenever they began.`,
        href: '/opportunities',
        tiles: [
          {
            label: `New ${name.toLowerCase()}`,
            value: sumDays(created.now),
            previous: sumDays(created.before),
            format: COUNT,
          },
          { label: 'Won', value: closed.now.won, previous: closed.before.won, format: COUNT },
          ...(canSeeRevenueTotals(ctx)
            ? [
                {
                  label: 'Value won',
                  value: closed.now.value,
                  previous: closed.before.value,
                  format: money,
                },
              ]
            : []),
        ],
        trend: {
          title: `New ${name.toLowerCase()}`,
          format: COUNT,
          days: created.now,
          previousDays: created.before,
        },
        breakdown: {
          title: 'Where they came from',
          format: COUNT,
          rows: sources.map((row) => ({ key: row.label, ...row })),
        },
      });
    }

    if (hasPermission(ctx, 'tickets.work')) {
      const read = (column: SQL) => (span: DateSpan) =>
        rows<DayValue>(
          tx,
          sql`select ${day(column)} as day, count(*)::int as value from tickets
              where ${mine} and deleted_at is null and ${during(column, span)} group by 1`,
        );
      const opened = await both(range, read(sql`created_at`));
      const solved = await both(range, read(sql`solved_at`));
      found.push({
        key: 'tickets',
        title: 'Helpdesk',
        description: 'Support tickets, by the day they arrived',
        href: '/helpdesk',
        tiles: [
          {
            label: 'New tickets',
            value: sumDays(opened.now),
            previous: sumDays(opened.before),
            format: COUNT,
          },
          {
            label: 'Solved',
            value: sumDays(solved.now),
            previous: sumDays(solved.before),
            format: COUNT,
          },
        ],
        trend: {
          title: 'New tickets',
          format: COUNT,
          days: opened.now,
          previousDays: opened.before,
        },
      });
    }

    if (hasPermission(ctx, 'reviews.view')) {
      const read = (span: DateSpan) =>
        rows<DayValue & { rating: number }>(
          tx,
          sql`select ${day(sql`created_at`)} as day, rating, count(*)::int as value
              from customer_reviews
              where ${mine} and deleted_at is null and ${during(sql`created_at`, span)}
              group by 1, 2`,
        );
      const { now, before } = await both(range, read);
      const average = (reviews: (DayValue & { rating: number })[]) =>
        reviews.length
          ? reviews.reduce((sum, row) => sum + row.rating * row.value, 0) / sumDays(reviews)
          : 0;
      found.push({
        key: 'reviews',
        title: 'Reviews',
        description: 'What customers said through your review links',
        href: '/reviews',
        tiles: [
          { label: 'Reviews', value: sumDays(now), previous: sumDays(before), format: COUNT },
          ...(now.length
            ? [
                {
                  label: 'Average rating out of 5',
                  value: average(now),
                  ...(before.length ? { previous: average(before) } : {}),
                  format: { kind: 'rating' } as const,
                },
              ]
            : []),
        ],
        trend: { title: 'Reviews', format: COUNT, days: now, previousDays: before },
        breakdown: {
          title: 'By stars',
          format: COUNT,
          rows: [5, 4, 3, 2, 1].map((stars) => ({
            key: String(stars),
            label: stars === 1 ? '1 star' : `${stars} stars`,
            value: sumDays(now.filter((row) => row.rating === stars)),
          })),
        },
      });
    }
    return found;
  });

  const invoices = areas.find((area) => area.key === 'invoices');
  if (invoices) {
    const owed = await getInvoiceTotals(ctx);
    invoices.tiles.push(
      { label: 'Owed to you now', value: Number(owed.outstanding), format: money },
      { label: 'Overdue now', value: Number(owed.overdue), format: money },
    );
  }

  const hasData = (area: InsightArea) =>
    area.tiles.some((tile) => tile.value !== 0 || (tile.previous ?? 0) !== 0);
  return {
    areas: areas.filter(hasData),
    empty: areas.filter((area) => !hasData(area)).map((area) => area.title),
  };
}
